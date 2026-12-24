// Little agents that walk between workshop stations and work on tool calls.

import { TAU, STATION_META, SLOT_OFFSETS, slotPosition, rgba, rr } from './scene.js';

export const MAX_AGENTS = 14;
export const AGENT_IDLE_MS = 26000;
export const BUBBLE_MS = 4200;

const ARCHETYPE_COUNT = 4;
const SKIN_TONES = ['#f3d0b0', '#e9bd98', '#d7a077', '#b97c55', '#94603f', '#f1c4a0'];
const HAIR_TONES = ['#2b1b12', '#4a2c18', '#6b3f1f', '#9b5520', '#8b6044', '#c9b28a', '#1f1a24'];

function hashCode(text) {
  let hash = 0;
  const value = String(text || 'local');
  for (let i = 0; i < value.length; i++) hash = (hash * 31 + value.charCodeAt(i)) | 0;
  return Math.abs(hash);
}

function stationOf(ev) {
  return STATION_META[ev?.station] ? ev.station : 'code';
}

function restSpotsOf(layout) {
  return layout.restSpots || layout.lounge;
}

// Every resting agent holds one claimed seat (restIdx). Pick the nearest free seat from
// `preferred`, skipping any claimed by another agent so nobody stacks on a resting spot.
function claimRestSpot(preferred, agents, layout, ignore) {
  const spots = restSpotsOf(layout);
  const used = new Set();
  for (const other of agents.values()) {
    if (other !== ignore && other.restIdx !== null && other.restIdx !== undefined) used.add(other.restIdx);
  }
  const n = spots.length;
  for (let k = 0; k < n; k++) {
    const i = (preferred + k) % n;
    if (!used.has(i)) return { index: i, ...spots[i] };
  }
  const i = Math.abs(preferred) % n;
  return { index: i, ...spots[i] };
}

export function createAgent(sessionID, layout, agents) {
  if (agents.size >= MAX_AGENTS) {
    let victim = null;
    let oldest = Infinity;
    for (const candidate of agents.values()) {
      if (candidate.state === 'doze' && candidate.lastEventAt < oldest) {
        oldest = candidate.lastEventAt;
        victim = candidate;
      }
    }
    if (victim) agents.delete(victim.sessionID);
    else agents.delete(agents.keys().next().value);
  }

  const hash = hashCode(sessionID);
  const rest = claimRestSpot(hash % restSpotsOf(layout).length, agents, layout);
  const agent = {
    sessionID,
    hue: (hash * 137.508) % 360,
    classId: (hash >>> 3) % ARCHETYPE_COUNT,
    skin: SKIN_TONES[(hash >>> 5) % SKIN_TONES.length],
    hair: HAIR_TONES[(hash >>> 9) % HAIR_TONES.length],
    x: rest.x,
    y: rest.y,
    targetX: rest.x,
    targetY: rest.y,
    dir: 1,
    phase: (hash % 1000) / 159,
    walkPhase: Math.random() * TAU,
    state: 'doze',
    station: null,
    targetStation: null,
    slot: 0,
    loungeIdx: rest.index,
    restIdx: rest.index,
    tool: '',
    stationColor: '#94a3b8',
    lastEventAt: 0,
    bubbleUntil: 0,
    blinkAt: performance.now() + 800 + Math.random() * 3000,
    speedMul: 0.9 + (hash % 20) / 100,
  };
  agents.set(sessionID, agent);
  return agent;
}

export function assignSlot(agent, stationId, agents, layout) {
  const used = new Set();
  for (const other of agents.values()) {
    if (other === agent) continue;
    const stationRef = other.targetStation || other.station;
    if (stationRef === stationId && (other.state === 'work' || other.state === 'walk' || other.state === 'doze')) {
      used.add(other.slot);
    }
  }
  let slot = 0;
  const totalSlots = SLOT_OFFSETS.length;
  while (used.has(slot) && slot < totalSlots) slot++;
  if (slot >= totalSlots) slot = 0;
  agent.slot = slot;
  agent.targetStation = stationId;
  agent.station = null;
  const p = slotPosition(layout, stationId, slot);
  agent.targetX = p.x;
  agent.targetY = p.y;
}

export function routeAgent(ev, agents, layout, stationActive, sparks) {
  const stationId = stationOf(ev);
  let agent = agents.get(ev.sessionID || 'local');
  if (!agent) agent = createAgent(ev.sessionID || 'local', layout, agents);
  assignSlot(agent, stationId, agents, layout);
  agent.restIdx = null;
  agent.tool = ev.tool || 'tool';
  agent.stationColor = STATION_META[stationId].color;
  agent.lastEventAt = Date.now();
  agent.bubbleUntil = performance.now() + BUBBLE_MS;
  agent.state = 'walk';
  stationActive[stationId] = performance.now();
  const st = layout.stations[stationId];
  burstAt(sparks, st.glowX, st.glowY, agent.stationColor, 14, layout);
}

export function spawnFromInitEvent(ev, agents, layout, stationActive) {
  if (!ev || !ev.sessionID) return;
  const stationId = stationOf(ev);
  let agent = agents.get(ev.sessionID);
  if (!agent) agent = createAgent(ev.sessionID, layout, agents);
  assignSlot(agent, stationId, agents, layout);
  agent.restIdx = null; // standing at the station slot now, not on a rug seat
  const p = slotPosition(layout, stationId, agent.slot);
  agent.x = p.x;
  agent.y = p.y;
  agent.targetX = p.x;
  agent.targetY = p.y;
  agent.tool = ev.tool || 'tool';
  agent.stationColor = STATION_META[stationId].color;
  agent.lastEventAt = Number(ev.ts) || Date.now();
  agent.bubbleUntil = 0;
  agent.dir = 1;
  if (Date.now() - agent.lastEventAt < AGENT_IDLE_MS) {
    agent.state = 'work';
    agent.station = stationId;
    stationActive[stationId] = performance.now();
  } else {
    agent.state = 'doze';
    agent.station = stationId;
  }
}

function pickLounge(agent, agents, layout) {
  const total = restSpotsOf(layout).length;
  return claimRestSpot(((agent.loungeIdx ?? 0) + 1) % total, agents, layout, agent);
}

export function updateAgents(agents, layout, ts, dt, sparks) {
  const realNow = Date.now();
  for (const agent of agents.values()) {
    if (agent.state === 'walk' || agent.state === 'stroll') {
      const dx = agent.targetX - agent.x;
      const dy = agent.targetY - agent.y;
      const dist = Math.hypot(dx, dy);
      const baseSpeed = agent.state === 'stroll' ? 44 : 112;
      const speed = baseSpeed * (layout.u / 0.8 + 0.25) * agent.speedMul;
      const step = Math.max(speed * dt, 0.001);
      if (dist <= Math.max(step, 1.5)) {
        agent.x = agent.targetX;
        agent.y = agent.targetY;
        if (agent.state === 'walk') {
          agent.state = 'work';
          agent.station = agent.targetStation;
        } else {
          agent.state = 'doze';
        }
      } else {
        agent.x += (dx / dist) * step;
        agent.y += (dy / dist) * step;
        if (dx < -0.5) agent.dir = -1;
        else if (dx > 0.5) agent.dir = 1;
        agent.walkPhase += dt * 10.5;
      }
    }

    if (agent.state === 'work' && realNow - agent.lastEventAt > AGENT_IDLE_MS) {
      const spot = pickLounge(agent, agents, layout);
      agent.loungeIdx = spot.index;
      agent.restIdx = spot.index; // reserve the seat before strolling so two agents never target it
      agent.targetX = spot.x;
      agent.targetY = spot.y;
      agent.targetStation = null;
      agent.station = null;
      agent.state = 'stroll';
    }

    if (sparks && agent.state === 'work' && realNow - agent.lastEventAt < 2600 && Math.random() < dt * 16) {
      const stationId = agent.station || agent.targetStation;
      const st = stationId ? layout.stations[stationId] : null;
      if (st) {
        emitSpark(
          sparks,
          st.glowX + (Math.random() - 0.5) * 22 * layout.u,
          st.glowY + (Math.random() - 0.5) * 16 * layout.u,
          agent.stationColor,
          layout,
        );
      }
    }
  }
}

export function drawAgents(c, agents, layout, ts) {
  const order = [...agents.values()].sort((a, b) => a.y - b.y);
  for (const agent of order) drawAgent(c, agent, layout, ts);
}

function drawAgent(c, a, L, ts) {
  const s = L.cs;
  const realNow = Date.now();
  const stale = realNow - a.lastEventAt;
  const stationId = a.state === 'walk' ? a.targetStation : a.station;
  const meta = STATION_META[stationId] || STATION_META.code;
  const charged = a.state === 'work' || a.state === 'walk';
  const walking = a.state === 'walk' || a.state === 'stroll';
  const working = a.state === 'work';
  const dozing = a.state === 'doze';

  let bob = 0;
  if (walking) bob = -Math.abs(Math.sin(a.walkPhase)) * 3.6 * s;
  else if (working) bob = Math.sin(ts / 180 + a.phase) * 1.4 * s;
  else bob = Math.sin(ts / 900 + a.phase) * 1.4 * s;

  const cx = a.x;
  const footY = a.y;
  const ground = footY + bob;
  const swing = walking ? Math.sin(a.walkPhase) : 0;

  const arch = a.classId ?? 0;
  const skin = a.skin || '#e9bd98';
  const hair = a.hair || '#3a2519';
  const cloak = `hsl(${a.hue} 44% 40%)`;
  const cloakLight = `hsl(${a.hue} 50% 54%)`;
  const cloakDark = `hsl(${a.hue} 42% 25%)`;
  const outline = 'rgba(22, 13, 8, 0.9)';
  const gold = '#e2b45c';

  const torsoTop = ground - 38 * s;
  const torsoBottom = torsoTop + 25 * s;
  const torsoMid = torsoTop + 12.5 * s;
  const headR = 12.5 * s;
  const headY = torsoTop - 8.5 * s;
  const shoulderY = torsoTop + 4 * s;

  // ground shadow
  c.save();
  c.fillStyle = 'rgba(0,0,0,0.34)';
  c.beginPath();
  c.ellipse(cx, footY + 2 * s, 19 * s, 5.4 * s, 0, 0, TAU);
  c.fill();
  c.restore();

  // recent-activity aura
  if (stale < 5000 && !dozing) {
    c.save();
    c.globalCompositeOperation = 'lighter';
    const glow = c.createRadialGradient(cx, torsoMid, 4 * s, cx, torsoMid, 52 * s);
    glow.addColorStop(0, rgba(meta.color, 0.22));
    glow.addColorStop(1, rgba(meta.color, 0));
    c.fillStyle = glow;
    c.beginPath();
    c.arc(cx, torsoMid, 52 * s, 0, TAU);
    c.fill();
    c.restore();
  }

  // cape behind body
  const sway = walking ? Math.sin(a.walkPhase) * 2.2 * s : Math.sin(ts / 1000 + a.phase) * 0.9 * s;
  c.save();
  c.beginPath();
  c.moveTo(cx - 13 * s, torsoTop + 3 * s);
  c.quadraticCurveTo(cx - 20 * s, torsoTop + 14 * s, cx - 17 * s + sway, ground - 8 * s);
  c.quadraticCurveTo(cx - 5 * s + sway, ground - 4.5 * s, cx + sway * 1.4, ground - 6.5 * s);
  c.quadraticCurveTo(cx + 6 * s + sway, ground - 4.5 * s, cx + 17 * s + sway, ground - 8 * s);
  c.quadraticCurveTo(cx + 20 * s, torsoTop + 14 * s, cx + 13 * s, torsoTop + 3 * s);
  c.closePath();
  c.fillStyle = cloakDark;
  c.fill();
  c.strokeStyle = outline;
  c.lineWidth = 1.4 * s;
  c.stroke();
  c.restore();

  // legs
  c.fillStyle = '#3a2c24';
  rr(c, cx - 8.5 * s + swing * 2 * s, torsoBottom - 2 * s, 6.4 * s, 10 * s, 2 * s);
  c.fill();
  rr(c, cx + 2.1 * s - swing * 2 * s, torsoBottom - 2 * s, 6.4 * s, 10 * s, 2 * s);
  c.fill();

  // boots
  const drawBoot = (bx, by) => {
    rr(c, bx, by, 10 * s, 7 * s, 2.6 * s);
    c.fillStyle = '#4a2c18';
    c.fill();
    c.strokeStyle = outline;
    c.lineWidth = 1.2 * s;
    c.stroke();
    c.fillStyle = 'rgba(255,205,130,0.16)';
    rr(c, bx + 1.6 * s, by + 1.2 * s, 5.6 * s, 1.6 * s, 0.8 * s);
    c.fill();
    c.fillStyle = '#24140b';
    c.fillRect(bx + 0.5 * s, by + 6.2 * s, 9 * s, 1.2 * s);
  };
  drawBoot(cx - 11.5 * s + swing * 3.2 * s, ground - 6.5 * s - Math.max(0, swing) * 0.8 * s);
  drawBoot(cx + 1.5 * s - swing * 3.2 * s, ground - 6.5 * s - Math.max(0, -swing) * 0.8 * s);

  // tunic body
  const tunicGrad = c.createLinearGradient(cx, torsoTop, cx, torsoBottom);
  tunicGrad.addColorStop(0, '#80603f');
  tunicGrad.addColorStop(0.55, '#62462e');
  tunicGrad.addColorStop(1, '#493121');
  rr(c, cx - 15 * s, torsoTop, 30 * s, 25 * s, 6 * s);
  c.fillStyle = tunicGrad;
  c.fill();
  c.strokeStyle = outline;
  c.lineWidth = 1.4 * s;
  c.stroke();

  // hem trim
  c.save();
  rr(c, cx - 15 * s, torsoTop, 30 * s, 25 * s, 6 * s);
  c.clip();
  c.fillStyle = 'rgba(226,180,92,0.35)';
  c.fillRect(cx - 15 * s, torsoBottom - 3 * s, 30 * s, 1.5 * s);
  c.restore();

  // belt + gold buckle
  const beltY = torsoBottom - 7 * s;
  rr(c, cx - 15.2 * s, beltY, 30.4 * s, 4.4 * s, 1.6 * s);
  c.fillStyle = '#332014';
  c.fill();
  c.strokeStyle = outline;
  c.lineWidth = 1.1 * s;
  c.stroke();
  rr(c, cx - 3.1 * s, beltY - 0.6 * s, 6.2 * s, 5.6 * s, 1.4 * s);
  c.fillStyle = gold;
  c.fill();
  c.strokeStyle = '#6b4a1d';
  c.lineWidth = 1 * s;
  c.stroke();
  c.fillStyle = '#332014';
  c.beginPath();
  c.arc(cx, beltY + 2.2 * s, 1.2 * s, 0, TAU);
  c.fill();

  // shoulder mantle
  c.save();
  c.beginPath();
  c.moveTo(cx - 15 * s, torsoTop + 2 * s);
  c.quadraticCurveTo(cx - 8 * s, torsoTop - 1.5 * s, cx, torsoTop + 3 * s);
  c.quadraticCurveTo(cx + 8 * s, torsoTop - 1.5 * s, cx + 15 * s, torsoTop + 2 * s);
  c.quadraticCurveTo(cx + 12 * s, torsoTop + 8.5 * s, cx, torsoTop + 7 * s);
  c.quadraticCurveTo(cx - 12 * s, torsoTop + 8.5 * s, cx - 15 * s, torsoTop + 2 * s);
  c.closePath();
  c.fillStyle = cloak;
  c.fill();
  c.strokeStyle = outline;
  c.lineWidth = 1.3 * s;
  c.stroke();
  c.restore();
  c.fillStyle = gold;
  c.beginPath();
  c.arc(cx, torsoTop + 6.4 * s, 2.1 * s, 0, TAU);
  c.fill();
  c.strokeStyle = '#6b4a1d';
  c.lineWidth = 0.8 * s;
  c.stroke();

  // chest sigil — gems glow in the active station's color
  const sigY = torsoTop + 12.7 * s;
  if (charged) {
    c.save();
    c.globalCompositeOperation = 'lighter';
    const sg = c.createRadialGradient(cx, sigY, 0, cx, sigY, 12 * s);
    sg.addColorStop(0, rgba(meta.color, 0.45));
    sg.addColorStop(1, rgba(meta.color, 0));
    c.fillStyle = sg;
    c.beginPath();
    c.arc(cx, sigY, 12 * s, 0, TAU);
    c.fill();
    c.restore();
  }
  c.save();
  c.translate(cx, sigY);
  c.rotate(Math.PI / 4);
  c.fillStyle = charged ? meta.color : '#7d6a52';
  rr(c, -2.6 * s, -2.6 * s, 5.2 * s, 5.2 * s, 0.8 * s);
  c.fill();
  c.strokeStyle = gold;
  c.lineWidth = 1.1 * s;
  c.stroke();
  c.restore();

  // arms + hands
  const armSwing = walking ? swing * 2.3 * s : working ? Math.sin(ts / 160 + a.phase) * 1.1 * s : Math.sin(ts / 900 + a.phase) * 0.4 * s;
  for (const side of [-1, 1]) {
    const sx = cx + side * 12.8 * s;
    const sy = shoulderY + 1.5 * s;
    const hx = cx + side * 18.2 * s + (working ? a.dir * 1.5 * s : 0);
    const hy = sy + 14 * s - side * armSwing;
    c.strokeStyle = outline;
    c.lineWidth = 7.4 * s;
    c.lineCap = 'round';
    c.beginPath();
    c.moveTo(sx, sy);
    c.lineTo(hx, hy);
    c.stroke();
    c.strokeStyle = cloak;
    c.lineWidth = 5.2 * s;
    c.beginPath();
    c.moveTo(sx, sy);
    c.lineTo(hx, hy);
    c.stroke();
    c.fillStyle = skin;
    c.beginPath();
    c.arc(hx, hy, 3.1 * s, 0, TAU);
    c.fill();
    c.strokeStyle = outline;
    c.lineWidth = 0.9 * s;
    c.stroke();
  }

  // ranger hood sits behind the head
  if (arch === 2) {
    c.beginPath();
    c.ellipse(cx, headY - 1 * s, 15.6 * s, 16.2 * s, 0, 0, TAU);
    c.fillStyle = cloak;
    c.fill();
    c.strokeStyle = outline;
    c.lineWidth = 1.4 * s;
    c.stroke();
  }

  // ears
  for (const side of [-1, 1]) {
    c.fillStyle = skin;
    c.beginPath();
    c.arc(cx + side * headR * 0.95, headY + 1.8 * s, 3 * s, 0, TAU);
    c.fill();
    c.strokeStyle = outline;
    c.lineWidth = 1.1 * s;
    c.stroke();
  }

  // face
  c.beginPath();
  c.arc(cx, headY, headR, 0, TAU);
  c.fillStyle = skin;
  c.fill();
  c.strokeStyle = outline;
  c.lineWidth = 1.4 * s;
  c.stroke();

  // hair fringe (clipped to the face)
  c.save();
  c.beginPath();
  c.arc(cx, headY, headR - 0.4 * s, 0, TAU);
  c.clip();
  c.fillStyle = hair;
  c.beginPath();
  c.moveTo(cx - headR, headY - 1.6 * s);
  c.quadraticCurveTo(cx - 7.5 * s, headY - 6.8 * s, cx - 4.2 * s, headY - 3.8 * s);
  c.quadraticCurveTo(cx - 1 * s, headY - 2.2 * s, cx + 0.6 * s, headY - 5.2 * s);
  c.quadraticCurveTo(cx + 3.6 * s, headY - 2.6 * s, cx + headR, headY - 3.4 * s);
  c.lineTo(cx + headR, headY - headR - 2 * s);
  c.lineTo(cx - headR, headY - headR - 2 * s);
  c.closePath();
  c.fill();
  c.restore();

  // cheeks
  c.fillStyle = 'rgba(214,105,105,0.28)';
  for (const side of [-1, 1]) {
    c.beginPath();
    c.arc(cx + side * 7.2 * s, headY + 4.8 * s, 2.4 * s, 0, TAU);
    c.fill();
  }

  // eyes
  const eyeY = headY + 0.6 * s;
  const eyeX1 = cx - 5.2 * s;
  const eyeX2 = cx + 5.2 * s;
  if (dozing) {
    c.strokeStyle = '#3a2418';
    c.lineWidth = 1.7 * s;
    c.lineCap = 'round';
    for (const ex of [eyeX1, eyeX2]) {
      c.beginPath();
      c.arc(ex, eyeY + 0.8 * s, 3 * s, 0.15 * Math.PI, 0.85 * Math.PI);
      c.stroke();
    }
  } else {
    const blink = ts > a.blinkAt && ts < a.blinkAt + 130;
    if (ts > a.blinkAt + 130) a.blinkAt = ts + 2200 + Math.random() * 3800;
    let lookX = a.dir * 0.8 * s;
    let lookY = 0;
    if (working && stationId && L.stations[stationId]) {
      const st = L.stations[stationId];
      const dx = st.glowX - cx;
      const dy = st.glowY - eyeY;
      const m = Math.hypot(dx, dy) || 1;
      lookX = (dx / m) * 1.1 * s;
      lookY = (dy / m) * 1.0 * s;
    }
    for (const ex of [eyeX1, eyeX2]) {
      if (blink) {
        c.strokeStyle = '#3a2418';
        c.lineWidth = 1.8 * s;
        c.lineCap = 'round';
        c.beginPath();
        c.moveTo(ex - 3 * s, eyeY);
        c.lineTo(ex + 3 * s, eyeY);
        c.stroke();
      } else {
        c.fillStyle = '#fffdf6';
        c.beginPath();
        c.ellipse(ex, eyeY, 3.4 * s, 4.1 * s, 0, 0, TAU);
        c.fill();
        c.fillStyle = '#2a1a12';
        c.beginPath();
        c.arc(ex + lookX, eyeY + lookY, 2.1 * s, 0, TAU);
        c.fill();
        c.fillStyle = 'rgba(255,255,255,0.9)';
        c.beginPath();
        c.arc(ex + lookX - 0.8 * s, eyeY + lookY - 1 * s, 0.8 * s, 0, TAU);
        c.fill();
      }
    }
  }

  // nose + mouth
  c.fillStyle = 'rgba(120,70,45,0.32)';
  c.beginPath();
  c.arc(cx, headY + 3.6 * s, 0.9 * s, 0, TAU);
  c.fill();
  if (dozing) {
    c.fillStyle = 'rgba(90,48,32,0.55)';
    c.beginPath();
    c.ellipse(cx, headY + 7.2 * s, 1.5 * s, 1 * s, 0, 0, TAU);
    c.fill();
  } else {
    c.strokeStyle = '#5a3020';
    c.lineWidth = 1.3 * s;
    c.lineCap = 'round';
    c.beginPath();
    c.arc(cx, headY + 5.6 * s, 2.7 * s, 0.18 * Math.PI, 0.82 * Math.PI);
    c.stroke();
  }

  // class headgear
  if (arch === 0) {
    // mage pointed hat
    const hatBaseY = headY - 8.2 * s;
    const tipX = cx + 1.8 * s + Math.sin(ts / 1200 + a.phase) * 0.5 * s;
    c.beginPath();
    c.moveTo(cx - 12.5 * s, hatBaseY);
    c.quadraticCurveTo(cx - 8 * s, headY - 27 * s, tipX, headY - 31.5 * s);
    c.quadraticCurveTo(cx + 3 * s, headY - 24 * s, cx + 12.5 * s, hatBaseY);
    c.closePath();
    const hg = c.createLinearGradient(cx, headY - 32 * s, cx, hatBaseY);
    hg.addColorStop(0, cloakLight);
    hg.addColorStop(0.55, cloak);
    hg.addColorStop(1, cloakDark);
    c.fillStyle = hg;
    c.fill();
    c.strokeStyle = outline;
    c.lineWidth = 1.4 * s;
    c.stroke();
    rr(c, cx - 11 * s, hatBaseY - 4.2 * s, 22 * s, 3.6 * s, 1.4 * s);
    c.fillStyle = gold;
    c.fill();
    c.strokeStyle = '#6b4a1d';
    c.lineWidth = 0.9 * s;
    c.stroke();
    // star emblem
    c.save();
    c.translate(cx, hatBaseY - 11 * s);
    c.fillStyle = gold;
    c.beginPath();
    for (let i = 0; i < 8; i++) {
      const rad = i % 2 ? 1.3 * s : 3.2 * s;
      const ang = (i * Math.PI) / 4 - Math.PI / 2;
      if (i === 0) c.moveTo(Math.cos(ang) * rad, Math.sin(ang) * rad);
      else c.lineTo(Math.cos(ang) * rad, Math.sin(ang) * rad);
    }
    c.closePath();
    c.fill();
    c.restore();
    // brim
    c.beginPath();
    c.ellipse(cx, hatBaseY + 0.4 * s, 18.5 * s, 4.3 * s, 0, 0, TAU);
    c.fillStyle = cloakDark;
    c.fill();
    c.strokeStyle = outline;
    c.lineWidth = 1.3 * s;
    c.stroke();
  } else if (arch === 1) {
    // knight helmet with crest
    c.beginPath();
    c.moveTo(cx - 1 * s, headY - headR - 0.5 * s);
    c.quadraticCurveTo(cx - 8 * s, headY - headR - 13 * s, cx + 10 * s, headY - headR - 10 * s);
    c.quadraticCurveTo(cx + 5 * s, headY - headR - 4 * s, cx + 2.5 * s, headY - headR + 1 * s);
    c.closePath();
    const pg = c.createLinearGradient(cx - 2 * s, headY - headR - 12 * s, cx + 9 * s, headY - headR - 5 * s);
    pg.addColorStop(0, cloakLight);
    pg.addColorStop(1, cloak);
    c.fillStyle = pg;
    c.fill();
    c.strokeStyle = outline;
    c.lineWidth = 1.2 * s;
    c.stroke();

    const helmR = headR + 1.8 * s;
    c.beginPath();
    c.arc(cx, headY, helmR, Math.PI, TAU);
    c.lineTo(cx + helmR, headY + 1.6 * s);
    c.lineTo(cx - helmR, headY + 1.6 * s);
    c.closePath();
    const steel = c.createLinearGradient(cx - helmR, headY - helmR, cx + helmR, headY);
    steel.addColorStop(0, '#d7dee8');
    steel.addColorStop(0.5, '#94a3b8');
    steel.addColorStop(1, '#475569');
    c.fillStyle = steel;
    c.fill();
    c.strokeStyle = outline;
    c.lineWidth = 1.4 * s;
    c.stroke();

    rr(c, cx - helmR, headY - 1.4 * s, helmR * 2, 4.2 * s, 1.8 * s);
    c.fillStyle = '#c99a4e';
    c.fill();
    c.strokeStyle = '#5e421a';
    c.lineWidth = 1 * s;
    c.stroke();
    c.strokeStyle = 'rgba(255,255,255,0.25)';
    c.lineWidth = 1.1 * s;
    c.beginPath();
    c.moveTo(cx, headY - helmR + 1 * s);
    c.lineTo(cx, headY - 1.5 * s);
    c.stroke();
    for (const side of [-1, 1]) {
      const gx = side < 0 ? cx - helmR : cx + helmR - 3.6 * s;
      rr(c, gx, headY + 1.6 * s, 3.6 * s, 7.2 * s, 1.5 * s);
      c.fillStyle = '#7b8798';
      c.fill();
      c.strokeStyle = outline;
      c.lineWidth = 1 * s;
      c.stroke();
    }
    rr(c, cx - 1.6 * s, headY + 1.2 * s, 3.2 * s, 7.4 * s, 1.4 * s);
    c.fillStyle = '#7b8798';
    c.fill();
    c.strokeStyle = outline;
    c.lineWidth = 1 * s;
    c.stroke();
  } else if (arch === 2) {
    // ranger hood rim
    c.save();
    c.strokeStyle = outline;
    c.lineWidth = 5.6 * s;
    c.lineCap = 'round';
    c.beginPath();
    c.arc(cx, headY - 0.6 * s, headR + 2 * s, Math.PI * 1.06, Math.PI * 1.94);
    c.stroke();
    c.strokeStyle = cloakLight;
    c.lineWidth = 3.4 * s;
    c.beginPath();
    c.arc(cx, headY - 0.6 * s, headR + 2 * s, Math.PI * 1.06, Math.PI * 1.94);
    c.stroke();
    c.restore();
  } else {
    // scholar cap with feather
    c.beginPath();
    c.ellipse(cx - 0.8 * s, headY - headR + 3.6 * s, 14.2 * s, 8.6 * s, -0.1, 0, TAU);
    const cg = c.createLinearGradient(cx, headY - headR - 7 * s, cx, headY - headR + 11 * s);
    cg.addColorStop(0, cloakLight);
    cg.addColorStop(0.6, cloak);
    cg.addColorStop(1, cloakDark);
    c.fillStyle = cg;
    c.fill();
    c.strokeStyle = outline;
    c.lineWidth = 1.4 * s;
    c.stroke();
    rr(c, cx - 11.6 * s, headY - 6.4 * s, 23.2 * s, 3.3 * s, 1.4 * s);
    c.fillStyle = '#5a3a20';
    c.fill();
    c.strokeStyle = '#2f1d10';
    c.lineWidth = 0.9 * s;
    c.stroke();
    c.fillStyle = gold;
    c.beginPath();
    c.arc(cx - 9 * s, headY - 4.8 * s, 1.5 * s, 0, TAU);
    c.fill();
    c.save();
    c.translate(cx + 9.5 * s, headY - headR + 1.8 * s);
    c.rotate(0.55);
    c.fillStyle = '#f4e6c8';
    c.beginPath();
    c.ellipse(0, -7 * s, 3.1 * s, 8.5 * s, 0, 0, TAU);
    c.fill();
    c.strokeStyle = outline;
    c.lineWidth = 1.1 * s;
    c.stroke();
    c.strokeStyle = '#b8863b';
    c.lineWidth = 1 * s;
    c.beginPath();
    c.moveTo(0, 1 * s);
    c.lineTo(0, -14 * s);
    c.stroke();
    c.restore();
  }

  // sleepy z's
  if (dozing) {
    const zt = (ts / 1400 + a.phase) % 1;
    c.save();
    c.font = `italic 700 ${Math.max(11, Math.round(13 * s))}px Palatino, Georgia, serif`;
    c.fillStyle = `rgba(243,228,197,${0.55 * (1 - zt)})`;
    c.fillText('z', cx + 16 * s + zt * 8 * s, headY - 10 * s - zt * 14 * s);
    if (zt > 0.3) {
      c.font = `italic 700 ${Math.max(13, Math.round(16 * s))}px Palatino, Georgia, serif`;
      c.fillStyle = `rgba(243,228,197,${0.44 * (1 - zt)})`;
      c.fillText('Z', cx + 23 * s + zt * 6 * s, headY - 21 * s - zt * 11 * s);
    }
    c.restore();
  }

  // tool bubble
  const remain = a.bubbleUntil - ts;
  if (remain > 0 && a.tool) {
    const alpha = Math.min(1, remain / 350);
    const text = a.tool.length > 20 ? a.tool.slice(0, 19) + '…' : a.tool;
    const fontSize = Math.max(10, Math.round(10.5 * s));
    c.save();
    c.font = `600 ${fontSize}px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`;
    const tw = c.measureText(text).width;
    const bw = tw + 16 * s;
    const bh = fontSize + 10 * s;
    const bx = Math.max(6, Math.min(L.w - bw - 6, cx - bw / 2));
    const bob2 = Math.sin(ts / 220 + a.phase) * 1.2 * s;
    const headTop = arch === 0
      ? headY - 31.5 * s
      : arch === 1
        ? headY - headR - 10 * s
        : arch === 2
          ? headY - headR - 5 * s
          : headY - headR - 5 * s;
    const by = Math.min(torsoTop, headTop) - bh - 12 * s + bob2;
    c.globalAlpha = alpha;
    rr(c, bx, by, bw, bh, 7 * s);
    c.fillStyle = 'rgba(8,12,22,0.92)';
    c.fill();
    c.strokeStyle = rgba(meta.color, 0.85);
    c.lineWidth = 1.4 * s;
    c.stroke();
    c.beginPath();
    c.moveTo(cx - 5 * s, by + bh - 0.5);
    c.lineTo(cx, by + bh + 6 * s);
    c.lineTo(cx + 5 * s, by + bh - 0.5);
    c.closePath();
    c.fillStyle = 'rgba(8,12,22,0.92)';
    c.fill();
    c.fillStyle = '#f8f1e3';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText(text, bx + bw / 2, by + bh / 2 + 1);
    c.restore();
  }
}

// ---------------------------------------------------------------------------
// Sparks
// ---------------------------------------------------------------------------

export function emitSpark(sparks, x, y, color, layout) {
  if (sparks.length > 300) return;
  const ang = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * 1.3;
  const speed = (18 + Math.random() * 55) * layout.u;
  sparks.push({
    x,
    y,
    vx: Math.cos(ang) * speed,
    vy: Math.sin(ang) * speed,
    life: 0.7 + Math.random() * 0.8,
    age: 0,
    size: (1.4 + Math.random() * 2) * layout.u,
    color,
  });
}

export function burstAt(sparks, x, y, color, count, layout) {
  for (let i = 0; i < count; i++) {
    emitSpark(
      sparks,
      x + (Math.random() - 0.5) * 12 * layout.u,
      y + (Math.random() - 0.5) * 10 * layout.u,
      color,
      layout,
    );
  }
}

export function updateAndDrawSparks(c, sparks, dt) {
  c.save();
  c.globalCompositeOperation = 'lighter';
  for (let i = sparks.length - 1; i >= 0; i--) {
    const p = sparks[i];
    p.age += dt;
    if (p.age >= p.life) {
      sparks.splice(i, 1);
      continue;
    }
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.vy -= 24 * dt;
    p.vx *= 1 - 1.2 * dt;
    p.vy *= 1 - 0.6 * dt;
    const alpha = 1 - p.age / p.life;
    const r = p.size * (1 + alpha * 0.5);
    const g = c.createRadialGradient(p.x, p.y, 0, p.x, p.y, r * 3);
    g.addColorStop(0, rgba(p.color, 0.85 * alpha));
    g.addColorStop(1, rgba(p.color, 0));
    c.fillStyle = g;
    c.beginPath();
    c.arc(p.x, p.y, r * 3, 0, TAU);
    c.fill();
  }
  c.restore();
}
