// The Workshop — single local server
//
// - Serves the static UI (index.html + src/workshop.js) on http://127.0.0.1:3000
// - WebSocket at /ws broadcasts live tool events
// - POST /tool accepts { tool, sessionID, callID } from the OpenCode plugin bridge
// - Keeps a small rolling log in memory + data/activity.jsonl

const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { WebSocketServer, WebSocket } = require('ws');

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '127.0.0.1';
const ROOT = __dirname;
const SRC_DIR = path.join(ROOT, 'src');
const DATA_DIR = path.join(ROOT, 'data');
const LOG_FILE = path.join(DATA_DIR, 'activity.jsonl');
const MAX_STORED_EVENTS = 200;
const MAX_LOG_BYTES = 1024 * 1024;
const OPENCODE_DB = process.env.OPENCODE_DB || path.join(process.env.HOME || '', '.local/share/opencode/opencode.db');
const XP_PER_EVENT = 10;
const GUILD_TITLES = ['Novice', 'Apprentice', 'Adept', 'Artificer', 'Runesmith', 'Arcanist', 'Grandmaster', 'Mythbound'];

// Guild progression: each tool call is a deed worth XP.
function xpForLevel(level) {
  return (150 * (level - 1) * level) / 2;
}

let totalEventCount = 0;

const achievements = {
  initialized: false,
  firstBlood: false,
  nightOwl: false,
  century: false,
  toolCollector: false,
  marathon: false,
  streakKeeper: false,
  weekendWatch: false,
  toolsUsed: new Set(),
  lastDate: null,
  currentStreak: 0,
  bestStreak: 0,
  dailyCount: 0
};

const hall = {
  decaying: false,
  lastActivity: 0,
  decayInterval: 60 * 60 * 1000,  // 1 hour in ms
  manaDecayPerInterval: 5,
  goldDecayPerInterval: 0.01,
  lastDecayed: 0,
  restorationActive: false
}

const weather = {
  initialized: false,
  temperature: null,
  condition: null,
  precipitation: null,
  lastUpdate: 0
};

function guildState() {
  const xp = totalEventCount * XP_PER_EVENT;
  let level = 1;
  while (level < 40 && xp >= xpForLevel(level + 1)) level++;
  const floorXp = xpForLevel(level);
  const nextXp = xpForLevel(level + 1);
  return {
    xp,
    deeds: totalEventCount,
    level,
    title: GUILD_TITLES[Math.min(level - 1, GUILD_TITLES.length - 1)],
    into: xp - floorXp,
    need: nextXp - floorXp,
  };
}

// ---------------------------------------------------------------------------
// Tool → station mapping
// ---------------------------------------------------------------------------

const STATIONS = [
  {
    id: 'library',
    label: "Sage's Library",
    color: '#10b981',
    patterns: ['read', 'grep', 'glob', 'list', 'ls', 'find', 'skill', 'todo', 'todowrite', 'task', 'subagent', 'agent', 'plan', 'ctx'],
  },
  {
    id: 'code',
    label: 'Runesmith Forge',
    color: '#f59e0b',
    patterns: ['edit', 'write', 'patch', 'apply_patch', 'multiedit', 'create', 'generate', 'image', 'video', 'artifact', 'render'],
  },
  {
    id: 'browse',
    label: 'Scrying Spire',
    color: '#ec4899',
    patterns: ['browse', 'webfetch', 'websearch', 'fetch', 'web', 'http', 'search'],
  },
  {
    id: 'notion',
    label: 'Owl Post',
    color: '#3b82f6',
    patterns: ['notion'],
  },
  {
    id: 'ops',
    label: 'Arcane Engine',
    color: '#8b5cf6',
    patterns: ['shell', 'bash', 'execute', 'command', 'run', 'cloudflare', 'deploy', 'worker', 'd1', 'r2', 'kv', 'dns', 'sql', 'sqlite', 'database', 'db', 'query', 'git', 'process', 'cron', 'schedule', 'automation'],
  },
  {
    id: 'nemesis',
    label: 'Shadow Lodge',
    color: '#6b7280',
    patterns: ['shadow', 'lurk', 'observe', 'sabotage', 'steal', 'disrupt'],
  },
];

const DEFAULT_STATION = STATIONS.find((s) => s.id === 'code');

function publicStations() {
  return STATIONS.map(({ id, label, color, patterns }) => ({ id, label, color, patterns: [...patterns] }));
}

function resolveStation(tool) {
  const name = String(tool || '').toLowerCase();
  if (!name) return DEFAULT_STATION;

  // Exact match first.
  for (const station of STATIONS) {
    if (station.patterns.includes(name)) return station;
  }

  // Longest prefix match ("notion-search" → notion, "browse_eval" → browse).
  let best = null;
  for (const station of STATIONS) {
    for (const pattern of station.patterns) {
      const sep = name.startsWith(pattern + '_') || name.startsWith(pattern + '-') || name.startsWith(pattern + '.');
      if ((sep || name.startsWith(pattern)) && (!best || pattern.length > best.length)) {
        best = { station, length: pattern.length };
      }
    }
  }
  return best ? best.station : DEFAULT_STATION;
}

// ---------------------------------------------------------------------------
// Event store
// ---------------------------------------------------------------------------

let recentEvents = [];
let eventSeq = 0;

function cleanText(value, fallback, maxLength) {
  const text = String(value ?? '')
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .trim()
    .slice(0, maxLength);
  return text || fallback;
}

// MCP bridges sometimes send a doubled server prefix ("notion_notion-fetch").
function tidyToolName(name) {
  return String(name || '').replace(/^([a-z0-9]+)_(?=\1[_-])/i, '');
}

function normalizeStored(raw) {
  if (!raw || typeof raw !== 'object' || typeof raw.tool !== 'string') return null;
  const tool = tidyToolName(cleanText(raw.tool, 'unknown', 80));
  const station = resolveStation(tool);
  return {
    id: cleanText(raw.id, `${raw.ts}-${Math.random().toString(36).slice(2, 7)}`, 80),
    tool,
    sessionID: cleanText(raw.sessionID, 'local', 80),
    callID: cleanText(raw.callID, '', 80),
    ts: Number(raw.ts) || Date.now(),
    station: station.id,
    stationLabel: station.label,
    stationColor: station.color,
  };
}

function buildEvent(payload) {
  const tool = tidyToolName(cleanText(payload.tool, 'unknown', 80));
  const sessionID = cleanText(payload.sessionID, 'local', 80);
  const callID = cleanText(payload.callID, '', 80);
  const station = resolveStation(tool);
  eventSeq += 1;
  return {
    id: `${Date.now().toString(36)}-${eventSeq.toString(36)}`,
    tool,
    sessionID,
    callID,
    ts: Date.now(),
    station: station.id,
    stationLabel: station.label,
    stationColor: station.color,
  };
}

function loadRecentEvents() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    if (!fs.existsSync(LOG_FILE)) return;
    const stat = fs.statSync(LOG_FILE);
    const raw = fs.readFileSync(LOG_FILE, 'utf8');
    let lines = raw.split('\n').filter(Boolean);
    totalEventCount = lines.length;
    if (stat.size > MAX_LOG_BYTES && lines.length > 400) {
      lines = lines.slice(-300);
      fs.writeFileSync(LOG_FILE, lines.join('\n') + '\n');
    }
    const parsed = [];
    for (const line of lines.slice(-600)) {
      try {
        const event = normalizeStored(JSON.parse(line));
        if (event) parsed.push(event);
      } catch {
        // ignore corrupt line
      }
    }
    recentEvents = parsed.slice(-MAX_STORED_EVENTS);
  } catch (error) {
    console.error(`[workshop] could not load log: ${error.message}`);
    recentEvents = [];
  }
}

function appendEventToFile(event) {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.appendFile(LOG_FILE, JSON.stringify(event) + '\n', () => {});
  } catch {
    // never let logging break the feed
  }
}

function saveAchievements() {
  try {
    // JSON.stringify turns a Set into {}; serialize it as an array instead
    const serializable = {
      ...achievements,
      toolsUsed: Array.from(achievements.toolsUsed || []),
    };
    fs.writeFileSync(
      path.join(DATA_DIR, 'achievements.json'),
      JSON.stringify(serializable, null, 2)
    );
  } catch {
    // never let persistence break the feed
  }
}

function loadAchievements() {
  try {
    const data = fs.readFileSync(path.join(DATA_DIR, 'achievements.json'), 'utf8');
    const loaded = JSON.parse(data);
    // merge loaded state, preserving initialized flag and booleans
    if (loaded.initialized) {
      Object.assign(achievements, loaded);
    }
  } catch {
    // fall back to in-memory state only
  }
  // toolsUsed must always be a Set: legacy files may hold an array or {} (old
  // JSON.stringify of a Set) — normalize so recordEvent never crashes on .add
  if (!(achievements.toolsUsed instanceof Set)) {
    achievements.toolsUsed = new Set(
      Array.isArray(achievements.toolsUsed) ? achievements.toolsUsed : []
    );
  }
}

function recordEvent(event) {
  recentEvents.push(event);
  if (recentEvents.length > MAX_STORED_EVENTS) recentEvents = recentEvents.slice(-MAX_STORED_EVENTS);
  totalEventCount += 1;
  appendEventToFile(event);
  broadcast({ type: 'tool-event', event, guild: guildState() });
  const time = new Date(event.ts).toLocaleTimeString('en-US', { hour12: false });
  console.log(`[${time}] ${event.tool}  (${event.sessionID.slice(-6)})  → ${event.stationLabel}`);

  // --- Hall decay tracking ---
  const now = Date.now();
  hall.lastActivity = now;
  const timeSinceLast = now - hall.lastDecayed;
  // If more than an hour since last decay application, check for decay
  if (timeSinceLast >= hall.decayInterval) {
    // Apply mana decay
    // We'll notify the frontend via WS broadcast that decay was applied
    hall.lastDecayed = now;
  }

  // --- Achievement evaluation ---
  if (!achievements.initialized) {
    achievements.initialized = true;
    achievements.firstBlood = true; // First Blood on first event
    achievements.nightOwl = false;
    achievements.century = false;
    achievements.toolCollector = false;
    achievements.marathon = false;
    achievements.streakKeeper = false;
    achievements.weekendWatch = false;
    achievements.toolsUsed = new Set();
    achievements.lastDate = null;
    achievements.currentStreak = 0;
    achievements.bestStreak = 0;
    achievements.dailyCount = 0;
  }

  // --- Achievement checks ---
  const newlyUnlocked = [];

  // First Blood: first tool call ever
  if (totalEventCount === 1) {
    achievements.firstBlood = true;
    newlyUnlocked.push('First Blood');
  }

  // Night Owl: tool call after 8 PM or before 6 AM
  const hour = new Date(event.ts).getHours();
  if (!achievements.nightOwl && (hour >= 20 || hour < 6)) {
    achievements.nightOwl = true;
    newlyUnlocked.push('Night Owl');
  }

  // Century: 100 total tool calls
  if (!achievements.century && totalEventCount >= 100) {
    achievements.century = true;
    newlyUnlocked.push('Century');
  }

  // Toolcollector: use at least 10 different tools
  const toolKey = event.tool.replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
  if (!achievements.toolCollector) {
    achievements.toolsUsed.add(toolKey);
    if (achievements.toolsUsed.size >= 10) {
      achievements.toolCollector = true;
      newlyUnlocked.push('Toolcollector');
    }
  }

  // Streak Keeper: consecutive days with activity
  const eventDate = localDateKey(event.ts);
  if (achievements.lastDate !== null) {
    const prevDate = achievements.lastDate;
    const dateDiff = (new Date(eventDate).getTime() - new Date(prevDate).getTime()) / 86400000;
    if (dateDiff <= 2 && dateDiff >= 0) { // same day or consecutive day
      achievements.currentStreak += 1;
    } else if (dateDiff > 2) {
      achievements.currentStreak = 1; // reset, started new streak from this event
    }
    if (achievements.currentStreak > achievements.bestStreak) {
      achievements.bestStreak = achievements.currentStreak;
    }
  } else {
    // first event ever
    achievements.currentStreak = 1;
  }
  achievements.lastDate = eventDate;
  if (!achievements.streakKeeper && achievements.currentStreak >= 7) {
    achievements.streakKeeper = true;
    newlyUnlocked.push('Streak Keeper');
  }

  // Weekend Watch: tool call on Saturday or Sunday
  const dayOfWeek = new Date(event.ts).getDay(); // 0=Sunday, 6=Saturday
  if (!achievements.weekendWatch && (dayOfWeek === 0 || dayOfWeek === 6)) {
    achievements.weekendWatch = true;
    newlyUnlocked.push('Weekend Watch');
  }

  // Marathon: 7 tool calls in a single day
  if (achievements.lastDate === eventDate) {
    achievements.dailyCount += 1;
  } else {
    achievements.dailyCount = 1; // new day, reset counter
  }
  if (!achievements.marathon && achievements.dailyCount >= 7) {
    achievements.marathon = true;
    newlyUnlocked.push('Marathon');
  }

  // Broadcast any newly unlocked achievements
  if (newlyUnlocked.length > 0) {
    saveAchievements();
    for (const name of newlyUnlocked) {
      broadcastAchievementUnlocked(name);
    }
  }

  // Hall decay: if enough time has passed since last decay, apply decay
  // and broadcast the updated state to the frontend
  if (hall.lastActivity - hall.lastDecayed >= hall.decayInterval) {
    hall.lastDecayed = hall.lastActivity;
    // Reduce vault mana by decay amount
    // Broadcast decay event to frontend
    broadcast({ type: 'hall-decay', manaLost: hall.manaDecayPerInterval, goldLost: hall.goldDecayPerInterval });
  }

}

// ---------------------------------------------------------------------------
// Weather: open-meteo polling for Vancouver (free, no API key)
// ---------------------------------------------------------------------------

function fetchWeather() {
  // Vancouver, BC coordinates
  const lat = 49.2827;
  const lon = -123.1207;
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&hourly=temperature_2m,precipitation,weathercode&timezone=America%2FVancouver&forecast_days=7`;
  fetch(url)
    .then((res) => res.json())
    .then((data) => {
      if (data && data.hourly && data.hourly.time && data.hourly.time.length > 0) {
        const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Vancouver' });
        const idx = data.hourly.time.findIndex((t) => t && t.startsWith(today));
        if (idx >= 0) {
          weather.temperature = data.hourly.temperature_2m?.[idx] ?? null;
          weather.precipitation = data.hourly.precipitation?.[idx] ?? 0;
          weather.condition = data.hourly.weathercode?.[idx] ?? null;
        }
      }
      broadcast({ type: 'weather-update', weather });
    })
    .catch((e) => {
      console.error('[workshop] weather fetch error:', e);
      // Fallback: cycle condition every 10 min
      weather.condition = Math.floor(Math.random() * 13);
      broadcast({ type: 'weather-update', weather });
    });
}

function startWeatherPolling() {
  // Initial fetch
  fetchWeather();
  // Poll every 30 minutes (1800000 ms)
  setInterval(fetchWeather, 1800000);
}

// ---------------------------------------------------------------------------
// Daily activity journal (plain recap from today's log)
// ---------------------------------------------------------------------------

function localDateKey(ts) {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function loadDayEvents(ts) {
  const key = localDateKey(ts);
  const byId = new Map();
  try {
    if (fs.existsSync(LOG_FILE)) {
      const lines = fs.readFileSync(LOG_FILE, 'utf8').split('\n');
      for (const line of lines) {
        if (!line) continue;
        try {
          const ev = normalizeStored(JSON.parse(line));
          if (ev && localDateKey(ev.ts) === key) byId.set(ev.id, ev);
        } catch {
          // ignore corrupt line
        }
      }
    }
  } catch {
    // fall back to in-memory events
  }
  for (const ev of recentEvents) {
    if (localDateKey(ev.ts) === key) byId.set(ev.id, ev);
  }
  return [...byId.values()].sort((a, b) => a.ts - b.ts);
}

function buildJournal() {
  const events = loadDayEvents(Date.now());
  const toolCounts = new Map();
  const stationCounts = new Map();
  const sessionSet = new Set();
  for (const ev of events) {
    toolCounts.set(ev.tool, (toolCounts.get(ev.tool) || 0) + 1);
    const label = STATIONS.find((s) => s.id === ev.station)?.label || ev.stationLabel || ev.station;
    stationCounts.set(label, (stationCounts.get(label) || 0) + 1);
    if (ev.sessionID) sessionSet.add(ev.sessionID);
  }
  const now = Date.now();
  const date = new Date();
  return {
    ok: true,
    date: date.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }),
    total: events.length,
    firstTs: events.length ? events[0].ts : now,
    lastTs: events.length ? events[events.length - 1].ts : now,
    sessions: [...sessionSet],
    tools: [...toolCounts.entries()]
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 8),
    stations: [...stationCounts.entries()]
      .map(([label, count]) => ({ label, count }))
      .sort((a, b) => b.count - a.count),
    events: events.slice(-400),
  };
}

function buildArchive(targetDate) {
  const events = loadDayEvents(targetDate.getTime());
  const toolCounts = new Map();
  const stationCounts = new Map();
  const sessionSet = new Set();
  const hourCounts = new Array(24).fill(0);
  
  for (const ev of events) {
    toolCounts.set(ev.tool, (toolCounts.get(ev.tool) || 0) + 1);
    const label = STATIONS.find((s) => s.id === ev.station)?.label || ev.stationLabel || ev.station;
    stationCounts.set(label, (stationCounts.get(label) || 0) + 1);
    if (ev.sessionID) sessionSet.add(ev.sessionID);
    const hour = new Date(ev.ts).getHours();
    hourCounts[hour]++;
  }
  
  const total = events.length;
  const xpEarned = total * XP_PER_EVENT;
  const dateKey = localDateKey(targetDate.getTime());
  const dateLabel = targetDate.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
  
  return {
    ok: true,
    dateKey,
    date: dateLabel,
    total,
    xpEarned,
    sessions: [...sessionSet],
    sessionCount: sessionSet.size,
    tools: [...toolCounts.entries()]
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 10),
    stations: [...stationCounts.entries()]
      .map(([label, count]) => ({ label, count }))
      .sort((a, b) => b.count - a.count),
    hourCounts,
    firstTs: events.length ? events[0].ts : targetDate.getTime(),
    lastTs: events.length ? events[events.length - 1].ts : targetDate.getTime(),
    events: events.slice(-400),
  };
}

// ---------------------------------------------------------------------------
// Tome of Days — 12-month activity heatmap from activity.jsonl
// ---------------------------------------------------------------------------

function buildTome() {
  const now = Date.now();
  const twelveMonthsAgo = now - 365 * 24 * 60 * 60 * 1000;
  const dayCounts = new Map();

  try {
    if (fs.existsSync(LOG_FILE)) {
      const lines = fs.readFileSync(LOG_FILE, 'utf8').split(chr(10));
      for (const line of lines) {
        if (!line) continue;
        try {
          const ev = normalizeStored(JSON.parse(line));
          if (ev && ev.ts >= twelveMonthsAgo) {
            const key = localDateKey(ev.ts);
            dayCounts.set(key, (dayCounts.get(key) || 0) + 1);
          }
        } catch { /* ignore corrupt line */ }
      }
    }
  } catch {
    for (const ev of recentEvents) {
      if (ev.ts >= twelveMonthsAgo) {
        const key = localDateKey(ev.ts);
        dayCounts.set(key, (dayCounts.get(key) || 0) + 1);
      }
    }
  }

  // Build 53x7 heatmap grid (8 weeks x 7 days, trimmed to 53 cells)
  const weeks = [];
  const sortedKeys = [...dayCounts.keys()].sort();
  for (const key of sortedKeys) {
    const d = new Date(Number(key.replace(/-/g, '/')));
    const dayOfWeek = d.getDay();
    const col = (dayOfWeek + 6) % 7;
    const weekIndex = Math.floor((d.getDate() - dayOfWeek + 14) / 7) - 1;
    if (!weeks[weekIndex]) weeks[weekIndex] = new Array(7).fill(0);
    weeks[weekIndex][col] = (weeks[weekIndex][col] || 0) + 1;
  }

  // Pad to 8x7 = 56 cells, then flatmap and slice to 53
  const heatmap = [];
  for (let w = 0; w < 8; w++) {
    heatmap.push(weeks[w] || new Array(7).fill(0));
  }
  const flatHeatmap = heatmap.flat().slice(0, 53);

  const totalEvents = dayCounts.size;
  const totalDays = [...new Set([...dayCounts.keys()])].size;

  return {
    ok: true,
    totalEvents,
    totalDays,
    heatmap: flatHeatmap,
    recentDays: [...dayCounts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 30)
      .map(([dateKey, count]) => ({
        date: dateKey,
        count,
      })),
  };
}

// ---------------------------------------------------------------------------
// Party Vault — today's mana (tokens) and gold (API cost) from OpenCode's DB
// ---------------------------------------------------------------------------

function readVault() {
  let db;
  try {
    if (!fs.existsSync(OPENCODE_DB)) return { ok: false, error: 'opencode.db not found' };
    const { DatabaseSync } = require('node:sqlite');
    db = new DatabaseSync(OPENCODE_DB, { readOnly: true });
    const now = new Date();
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const row = db.prepare(`
      SELECT COUNT(*) AS sessions,
             COALESCE(SUM(tokens_input), 0) AS input,
             COALESCE(SUM(tokens_output), 0) AS output,
             COALESCE(SUM(tokens_reasoning), 0) AS reasoning,
             COALESCE(SUM(tokens_cache_read), 0) AS cacheRead,
             COALESCE(SUM(cost), 0) AS cost
      FROM session_v2
      WHERE time_updated >= ?
    `).get(start) || {};
    const input = Number(row.input) || 0;
    const output = Number(row.output) || 0;
    const reasoning = Number(row.reasoning) || 0;
    return {
      ok: true,
      sessions: Number(row.sessions) || 0,
      mana: input + output + reasoning,
      tokens: { input, output, reasoning, cacheRead: Number(row.cacheRead) || 0 },
      gold: Number(row.cost) || 0,
      dayStart: start,
    };
  } catch (error) {
    return { ok: false, error: error.message };
  } finally {
    try { db?.close(); } catch { /* ignore */ }
  }
}

// ---------------------------------------------------------------------------
// WebSocket
// ---------------------------------------------------------------------------

const wss = new WebSocketServer({ noServer: true });

function broadcast(message) {
  const data = JSON.stringify(message);
  for (const client of wss.clients) {
    if (client.readyState === WebSocket.OPEN) client.send(data);
  }
}

function broadcastAchievementUnlocked(achievementName) {
  broadcast({ type: 'achievement-unlocked', achievement: achievementName });
}

wss.on('connection', (ws) => {
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  ws.on('close', () => {});
  ws.on('error', () => {});
  ws.send(JSON.stringify({
    type: 'init',
    events: recentEvents.slice(-MAX_STORED_EVENTS),
    stations: publicStations(),
    guild: guildState(),
    weather: {
      temperature: weather.temperature || null,
      condition: weather.condition || null,
      precipitation: weather.precipitation || 0,
    },
    now: Date.now(),
  }));
});

setInterval(() => {
  for (const client of wss.clients) {
    if (client.isAlive === false) {
      client.terminate();
      continue;
    }
    client.isAlive = false;
    try { client.ping(); } catch {}
  }
  // Broadcast weather update to all connected clients
  if (weather.initialized) {
    const weatherMsg = JSON.stringify({
      type: 'weather-update',
      temperature: weather.temperature || null,
      condition: weather.condition || null,
      precipitation: weather.precipitation || 0,
    });
    for (const client of wss.clients) {
      if (client.readyState === WebSocket.OPEN) client.send(weatherMsg);
    }
  }
}, 30000).unref();

// ---------------------------------------------------------------------------
// Static files + HTTP API
// ---------------------------------------------------------------------------

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function sendJson(res, status, body) {
  const data = JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(data);
}

function sendText(res, status, text) {
  res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(text);
}

function serveStatic(res, pathname) {
  if (pathname === '/favicon.ico') {
    res.writeHead(204);
    res.end();
    return;
  }

  let rel = pathname === '/' ? '/index.html' : pathname;
  let decoded;
  try {
    decoded = decodeURIComponent(rel);
  } catch {
    sendText(res, 400, 'Bad request');
    return;
  }

  const filePath = path.normalize(path.join(ROOT, decoded));
  const allowed = filePath === path.join(ROOT, 'index.html') || filePath.startsWith(SRC_DIR + path.sep);
  if (!allowed) {
    sendText(res, 404, 'Not found');
    return;
  }

  fs.readFile(filePath, (error, buffer) => {
    if (error) {
      sendText(res, 404, 'Not found');
      return;
    }
    const type = MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream';
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store' });
    res.end(buffer);
  });
}

function handleToolPost(req, res) {
  let size = 0;
  const chunks = [];
  req.on('data', (chunk) => {
    size += chunk.length;
    if (size > 64 * 1024) {
      sendJson(res, 413, { ok: false, error: 'payload too large' });
      req.destroy();
      return;
    }
    chunks.push(chunk);
  });
  req.on('end', () => {
    if (req.destroyed) return;
    let payload;
    try {
      payload = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
    } catch {
      sendJson(res, 400, { ok: false, error: 'invalid json' });
      return;
    }
    const event = buildEvent(payload);
    recordEvent(event);

    // Save achievements to disk
    saveAchievements();

    // Broadcast any newly unlocked achievements
    if (achievements.firstBlood && totalEventCount === 1) {
      broadcastAchievementUnlocked('First Blood');
    }
    if (achievements.nightOwl) {
      broadcastAchievementUnlocked('Night Owl');
    }
    if (achievements.century) {
      broadcastAchievementUnlocked('Century');
    }
    if (achievements.toolCollector) {
      broadcastAchievementUnlocked('Toolcollector');
    }
    if (achievements.marathon) {
      broadcastAchievementUnlocked('Marathon');
    }
    if (achievements.streakKeeper) {
      broadcastAchievementUnlocked('Streak Keeper');
    }
    if (achievements.weekendWatch) {
      broadcastAchievementUnlocked('Weekend Watch');
    }

    sendJson(res, 200, { ok: true, event });
  });
  req.on('error', () => {
    if (!res.headersSent) sendJson(res, 400, { ok: false, error: 'bad request' });
  });
}

const server = http.createServer((req, res) => {
  let url;
  try {
    url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  } catch {
    sendText(res, 400, 'Bad request');
    return;
  }

  if (req.method === 'GET' && url.pathname === '/health') {
    sendJson(res, 200, {
      status: 'ok',
      service: 'agent-workshop',
      clients: wss.clients.size,
      events: recentEvents.length,
    });
    return;
  }

  if (req.method === 'GET' && url.pathname === '/api/log') {
    const limit = Math.min(Math.max(Number(url.searchParams.get('limit')) || 60, 1), 200);
    sendJson(res, 200, { ok: true, events: recentEvents.slice(-limit) });
    return;
  }

  if (req.method === 'GET' && url.pathname === '/api/journal') {
    sendJson(res, 200, buildJournal());
    return;
  }

  if (req.method === 'GET' && url.pathname === '/api/archive') {
    const dateParam = url.searchParams.get('date');
    let targetDate = new Date();
    if (dateParam) {
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateParam);
      targetDate = m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : new Date(NaN);
      if (!m || targetDate.getFullYear() !== Number(m[1]) || targetDate.getMonth() !== Number(m[2]) - 1 || targetDate.getDate() !== Number(m[3])) {
        sendJson(res, 400, { ok: false, error: 'invalid date' });
        return;
      }
    }
    sendJson(res, 200, buildArchive(targetDate));
    return;
  }

  if (req.method === 'GET' && url.pathname === '/api/tome') {
    const tome = buildTome();
    sendJson(res, 200, tome);
    return;
  }

  if (req.method === 'GET' && url.pathname === '/api/vault') {
    sendJson(res, 200, readVault());
    return;
  }

  if (req.method === 'POST' && url.pathname === '/tool') {
    handleToolPost(req, res);
    return;
  }

  // ── OpenCode Session Proxy ──────────────────────────────────────────────
  // Proxies requests to the OpenCode CLI API (opencode-cli api <method> <path>)
  // The CLI handles authentication internally.

  const OPENCODE_CLI = '/Applications/OpenCode.app/Contents/Resources/opencode-cli';

  function callOpenCode(method, apiPath, body, callback) {
    const args = ['api', method, apiPath];
    if (body) {
      args.push('-d', JSON.stringify(body));
    }
    execFile(OPENCODE_CLI, args, { timeout: 10000 }, (err, stdout, stderr) => {
      if (err) {
        callback(err, null);
        return;
      }
      try {
        const data = JSON.parse(stdout);
        callback(null, data);
      } catch (parseErr) {
        callback(new Error(`JSON parse error: ${parseErr.message}`), null);
      }
    });
  }

  // GET /api/sessions — list all sessions
  if (req.method === 'GET' && url.pathname === '/api/sessions') {
    callOpenCode('GET', '/api/session', null, (err, data) => {
      if (err) {
        sendJson(res, 502, { error: 'OpenCode API unavailable', detail: err.message });
      } else {
        sendJson(res, 200, data);
      }
    });
    return;
  }

  // GET /api/sessions/:id/messages — get session messages
  const messagesMatch = url.pathname.match(/^\/api\/sessions\/([^/]+)\/messages$/);
  if (req.method === 'GET' && messagesMatch) {
    const sessionId = messagesMatch[1];
    callOpenCode('GET', `/api/session/${sessionId}/message`, null, (err, data) => {
      if (err) {
        sendJson(res, 502, { error: 'OpenCode API unavailable', detail: err.message });
      } else {
        sendJson(res, 200, data);
      }
    });
    return;
  }

  // POST /api/sessions/:id/prompt — send a prompt
  const promptMatch = url.pathname.match(/^\/api\/sessions\/([^/]+)\/prompt$/);
  if (req.method === 'POST' && promptMatch) {
    const sessionId = promptMatch[1];
    let body = '';
    req.on('data', chunk => { body += chunk; });
    req.on('end', () => {
      try {
        const parsed = JSON.parse(body);
        callOpenCode('POST', `/api/session/${sessionId}/prompt`, parsed, (err, data) => {
          if (err) {
            sendJson(res, 502, { error: 'OpenCode API unavailable', detail: err.message });
          } else {
            sendJson(res, 200, data);
          }
        });
      } catch (e) {
        sendJson(res, 400, { error: 'Invalid JSON body' });
      }
    });
    return;
  }

  // POST /api/sessions/:id/interrupt — interrupt a session
  const interruptMatch = url.pathname.match(/^\/api\/sessions\/([^/]+)\/interrupt$/);
  if (req.method === 'POST' && interruptMatch) {
    const sessionId = interruptMatch[1];
    callOpenCode('POST', `/api/session/${sessionId}/interrupt`, null, (err, data) => {
      if (err) {
        sendJson(res, 502, { error: 'OpenCode API unavailable', detail: err.message });
      } else {
        sendJson(res, 200, data);
      }
    });
    return;
  }

  // POST /api/sessions — create a new session
  if (req.method === 'POST' && url.pathname === '/api/sessions') {
    let body = '';
    req.on('data', chunk => { body += chunk; });
    req.on('end', () => {
      try {
        const parsed = body ? JSON.parse(body) : {};
        callOpenCode('POST', '/api/session', parsed, (err, data) => {
          if (err) {
            sendJson(res, 502, { error: 'OpenCode API unavailable', detail: err.message });
          } else {
            sendJson(res, 200, data);
          }
        });
      } catch (e) {
        sendJson(res, 400, { error: 'Invalid JSON body' });
      }
    });
    return;
  }

  // GET /api/models — list available models
  if (req.method === 'GET' && url.pathname === '/api/models') {
    callOpenCode('GET', '/api/model', null, (err, data) => {
      if (err) {
        sendJson(res, 502, { error: 'OpenCode API unavailable', detail: err.message });
      } else {
        sendJson(res, 200, data);
      }
    });
    return;
  }

  if (req.method === 'GET' || req.method === 'HEAD') {
    serveStatic(res, url.pathname);
    return;
  }

  sendText(res, 405, 'Method not allowed');
});

server.on('upgrade', (req, socket, head) => {
  let pathname = '';
  try {
    pathname = new URL(req.url, 'http://localhost').pathname;
  } catch {
    socket.destroy();
    return;
  }
  if (pathname !== '/ws') {
    socket.destroy();
    return;
  }
  wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
});

// ── OpenCode Event Stream Proxy ───────────────────────────────────────────
// Uses opencode-cli to stream events (handles auth automatically)

const OPENCODE_CLI = '/Applications/OpenCode.app/Contents/Resources/opencode-cli';
let opencodeEventProcess = null;
let opencodeReconnectTimer = null;

function connectOpenCodeEvents() {
  if (opencodeEventProcess) {
    opencodeEventProcess.kill();
  }

  const { spawn } = require('child_process');
  const proc = spawn(OPENCODE_CLI, ['api', 'GET', '/api/event'], {
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  opencodeEventProcess = proc;
  let buffer = '';

  proc.stdout.on('data', (chunk) => {
    buffer += chunk.toString();

    // Parse SSE events (separated by double newlines)
    const parts = buffer.split('\n\n');
    buffer = parts.pop() || ''; // Keep incomplete part

    for (const part of parts) {
      const lines = part.split('\n');
      let eventType = '';
      let eventData = '';

      for (const line of lines) {
        if (line.startsWith('event: ')) {
          eventType = line.slice(7).trim();
        } else if (line.startsWith('data: ')) {
          eventData = line.slice(6);
        }
      }

      if (eventData) {
        try {
          const parsed = JSON.parse(eventData);
          console.log('[workshop] OpenCode event:', eventType || parsed.type);
          // Forward to all WebSocket clients
          broadcast({
            type: 'opencode-event',
            eventType: eventType || parsed.type,
            data: parsed,
          });
        } catch (e) {
          // Skip malformed events
        }
      }
    }
  });

  proc.stderr.on('data', (chunk) => {
    const msg = chunk.toString().trim();
    if (msg && !msg.includes('heartbeat')) {
      console.error('[workshop] OpenCode event stream error:', msg);
    }
  });

  proc.on('close', (code) => {
    console.log(`[workshop] OpenCode event stream closed (code ${code})`);
    opencodeEventProcess = null;
    scheduleOpenCodeReconnect();
  });

  proc.on('error', (err) => {
    console.error('[workshop] OpenCode event stream process error:', err.message);
    scheduleOpenCodeReconnect();
  });
}

function scheduleOpenCodeReconnect() {
  if (opencodeReconnectTimer) return;
  opencodeReconnectTimer = setTimeout(() => {
    opencodeReconnectTimer = null;
    console.log('[workshop] Reconnecting to OpenCode event stream...');
    connectOpenCodeEvents();
  }, 5000);
}

server.on('error', (error) => {
  if (error.code === 'EADDRINUSE') {
    console.error(`[workshop] port ${PORT} is already in use. Stop the other server or run PORT=3001 npm start.`);
  } else {
    console.error(`[workshop] server error: ${error.message}`);
  }
  process.exit(1);
});

loadRecentEvents();
loadAchievements();
startWeatherPolling();
connectOpenCodeEvents();

server.listen(PORT, HOST, () => {
  console.log('');
  console.log('  🛠  The Workshop is open');
  console.log(`     http://${HOST}:${PORT}`);
  console.log('');
});
