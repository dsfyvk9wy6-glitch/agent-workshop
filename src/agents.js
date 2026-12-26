// Little agents that walk between workshop stations and work on tool calls.
//
// Art direction (settled 2026-12-24): real people in a grounded workspace —
// crisp flat vector shapes, ~2.5-head proportions, distinct silhouette per
// archetype, small held props. RPG energy lives in the UI language, not in
// spell effects: no capes, no glowing sigils, just people working.

import { TAU, STATION_META, SLOT_OFFSETS, slotPosition, rgba, rr, clamp } from './scene.js';

export const MAX_AGENTS = 14;
export const AGENT_IDLE_MS = 26000;
export const BUBBLE_MS = 4200;

const ARCHETYPE_COUNT = 4;
export const ARCHETYPE_NAMES = ['Scholar', 'Artificer', 'Scout', 'Scribe'];
const SKIN_TONES = ['#f3d0b0', '#e9bd98', '#d7a077', '#b97c55', '#94603f', '#f1c4a0'];
const HAIR_TONES = ['#2b1b12', '#4a2c18', '#6b3f1f', '#9b5520', '#8b6044', '#c9b28a', '#1f1a24'];

// Tight, cohesive wardrobe palette — muted adventure-casual, no rainbow hues.
const CLOTHES = [
  '#b5543c', // terracotta
  '#5d7a52', // olive
  '#4a7a8a', // slate teal
  '#c9973b', // mustard
  '#4a6fa5', // dusty blue
  '#8a8f98', // stone grey
  '#a8574f', // rust
  '#5d6b7a', // steel
];
const PANTS = ['#3a3f4a', '#4a3b2f', '#2f3a3f', '#44384a', '#3d3a33', '#333d33'];
const BOOTS = ['#2a2118', '#33261a', '#241d16', '#3a2a1c'];
const HATS = ['#5d7a52', '#4a6fa5', '#b5543c', '#8a8f98', '#c9973b', '#6b4f8a'];
const SCARVES = ['#c9973b', '#b5543c', '#5d7a52', '#8a8f98'];

const OUTLINE = 'rgba(27,23,18,0.9)';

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

// Lighten (+amt) or darken (-amt) a hex colour for cheap shading.
function shade(hex, amt) {
  const clean = String(hex).replace('#', '');
  const full = clean.length === 3 ? clean.split('').map((ch) => ch + ch).join('') : clean;
  const num = parseInt(full, 16) || 0;
  const r = clamp(((num >> 16) & 255) + amt, 0, 255);
  const g = clamp(((num >> 8) & 255) + amt, 0, 255);
  const b = clamp((num & 255) + amt, 0, 255);
  return `rgb(${r | 0},${g | 0},${b | 0})`;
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
    cloth: CLOTHES[(hash >>> 11) % CLOTHES.length],
    pants: PANTS[(hash >>> 13) % PANTS.length],
    boot: BOOTS[(hash >>> 15) % BOOTS.length],
    hairStyle: (hash >>> 17) % 5,
    hat: HATS[(hash >>> 21) % HATS.length],
    scarfColor: SCARVES[(hash >>> 23) % SCARVES.length],
    wearsScarf: (hash & 7) === 0,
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
  burstAt(sparks, st.glowX, st.glowY, agent.stationColor, 10, layout);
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

    if (sparks && agent.state === 'work' && realNow - agent.lastEventAt < 2600 && Math.random() < dt * 14) {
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

// ---------------------------------------------------------------------------
// Character drawing — real people, crisp vector, distinct silhouettes
// ---------------------------------------------------------------------------

function drawAgent(c, a, L, ts) {
  const s = L.cs;
  const realNow = Date.now();
  const stale = realNow - a.lastEventAt;
  const stationId = a.state === 'walk' ? a.targetStation : a.station;
  const meta = STATION_META[stationId] || STATION_META.code;
  const working = a.state === 'work';
  const walking = a.state === 'walk' || a.state === 'stroll';
  const dozing = a.state === 'doze';

  // --- Command Post highlight glow ---
  if (a.highlighted) {
    const pulse = 0.6 + 0.4 * Math.sin(ts / 300);
    c.save();
    c.globalAlpha = pulse * 0.35;
    c.fillStyle = '#f2c14e';
    c.beginPath();
    c.arc(a.x, a.y - 20 * s, 28 * s, 0, Math.PI * 2);
    c.fill();
    c.restore();
  }

  let bob = 0;
  if (walking) bob = -Math.abs(Math.sin(a.walkPhase)) * 3.2 * s;
  else if (working) bob = Math.sin(ts / 200 + a.phase) * 1.2 * s;
  else bob = Math.sin(ts / 950 + a.phase) * 1.2 * s;

  const cx = a.x;
  const footY = a.y;
  const ground = footY + bob;
  const swing = walking ? Math.sin(a.walkPhase) : 0;
  const dir = a.dir || 1;

  const arch = a.classId ?? 0;
  const skin = a.skin || '#e9bd98';
  const skinShade = shade(skin, -26);
  const hair = a.hair || '#3a2519';
  const cloth = a.cloth || CLOTHES[0];
  const clothDark = shade(cloth, -30);
  const clothLight = shade(cloth, 18);
  const pants = a.pants || PANTS[0];
  const boot = a.boot || BOOTS[0];
  const hairStyle = arch === 3 ? 1 : (a.hairStyle ?? 0); // Scribes always wear the bun base

  // --- skeleton (~2.5 heads tall) ---
  const headR = 12.5 * s;
  const torsoH = 25 * s;
  const torsoTop = ground - 38 * s;
  const torsoBottom = torsoTop + torsoH;
  const torsoMid = torsoTop + 12.5 * s;
  const headY = torsoTop - 8.5 * s;
  const shoulderY = torsoTop + 4 * s;
  const torsoHalfW = 15 * s;

  // ground shadow
  c.save();
  c.fillStyle = 'rgba(0,0,0,0.30)';
  c.beginPath();
  c.ellipse(cx, footY + 2 * s, 17 * s, 4.6 * s, 0, 0, TAU);
  c.fill();
  c.restore();

  // --- backpack peeking behind the shoulders (Scout silhouette) ---
  if (arch === 2) {
    c.save();
    c.fillStyle = shade(cloth, -46);
    c.strokeStyle = OUTLINE;
    c.lineWidth = 1.2 * s;
    for (const side of [-1, 1]) {
      rr(c, cx + side * (torsoHalfW - 2 * s) - (side < 0 ? 6 * s : 0), torsoTop + 3 * s, 6 * s, 16 * s, 3 * s);
      c.fill();
      c.stroke();
    }
    c.restore();
  }

  // --- legs (pants) ---
  c.save();
  c.fillStyle = pants;
  c.strokeStyle = OUTLINE;
  c.lineWidth = 1.1 * s;
  rr(c, cx - 8.5 * s + swing * 2 * s, torsoBottom - 2 * s, 6.4 * s, 11 * s, 2.4 * s);
  c.fill();
  c.stroke();
  rr(c, cx + 2.1 * s - swing * 2 * s, torsoBottom - 2 * s, 6.4 * s, 11 * s, 2.4 * s);
  c.fill();
  c.stroke();
  c.restore();

  // --- boots ---
  const drawBoot = (bx, by) => {
    rr(c, bx, by, 10 * s, 6.5 * s, 2.4 * s);
    c.fillStyle = boot;
    c.fill();
    c.strokeStyle = OUTLINE;
    c.lineWidth = 1.1 * s;
    c.stroke();
    c.fillStyle = 'rgba(255,255,255,0.10)';
    rr(c, bx + 1.6 * s, by + 1.2 * s, 5.4 * s, 1.5 * s, 0.8 * s);
    c.fill();
    c.fillStyle = shade(boot, -22);
    c.fillRect(bx + 0.5 * s, by + 5.6 * s, 9 * s, 1.1 * s);
  };
  drawBoot(cx - 11.5 * s + swing * 3.2 * s, ground - 6 * s - Math.max(0, swing) * 0.8 * s);
  drawBoot(cx + 1.5 * s - swing * 3.2 * s, ground - 6 * s - Math.max(0, -swing) * 0.8 * s);

  // --- torso: base shirt/sweater, then the archetype layer on top ---
  const torsoPath = () => {
    rr(c, cx - torsoHalfW, torsoTop, torsoHalfW * 2, torsoH, 6 * s);
  };
  const torsoGrad = c.createLinearGradient(cx, torsoTop, cx, torsoBottom);
  torsoGrad.addColorStop(0, clothLight);
  torsoGrad.addColorStop(0.5, cloth);
  torsoGrad.addColorStop(1, clothDark);

  if (arch === 3) {
    // Scribe: collared shirt base (apron drawn over it below)
    torsoGrad.addColorStop(0, '#e8e2d2');
    torsoGrad.addColorStop(1, '#c9c2b0');
  }
  torsoPath();
  c.fillStyle = torsoGrad;
  c.fill();
  c.strokeStyle = OUTLINE;
  c.lineWidth = 1.3 * s;
  c.stroke();

  if (arch === 0) {
    // Scholar: open cardigan — shirt strip down the middle + edge lines
    c.save();
    torsoPath();
    c.clip();
    c.fillStyle = '#e6ddc8';
    c.fillRect(cx - 3.5 * s, torsoTop, 7 * s, torsoH);
    c.strokeStyle = clothDark;
    c.lineWidth = 1.2 * s;
    c.beginPath();
    c.moveTo(cx - 4.5 * s, torsoTop + 1 * s);
    c.lineTo(cx - 4.5 * s, torsoBottom);
    c.moveTo(cx + 4.5 * s, torsoTop + 1 * s);
    c.lineTo(cx + 4.5 * s, torsoBottom);
    c.stroke();
    c.restore();
    // V-neck
    c.strokeStyle = '#c9bfa8';
    c.lineWidth = 1.4 * s;
    c.beginPath();
    c.moveTo(cx - 5 * s, torsoTop + 1.5 * s);
    c.lineTo(cx, torsoTop + 6 * s);
    c.lineTo(cx + 5 * s, torsoTop + 1.5 * s);
    c.stroke();
  } else if (arch === 1) {
    // Artificer: utility vest over a tee — side panels + pockets
    c.save();
    torsoPath();
    c.clip();
    c.fillStyle = shade(a.hat || cloth, -10);
    c.fillRect(cx - torsoHalfW, torsoTop, 8 * s, torsoH);
    c.fillRect(cx + torsoHalfW - 8 * s, torsoTop, 8 * s, torsoH);
    c.fillStyle = 'rgba(0,0,0,0.22)';
    rr(c, cx - torsoHalfW + 1.5 * s, torsoMid + 2 * s, 5.5 * s, 4.5 * s, 1 * s);
    c.fill();
    rr(c, cx + torsoHalfW - 7 * s, torsoMid + 2 * s, 5.5 * s, 4.5 * s, 1 * s);
    c.fill();
    c.restore();
    // tee collar
    c.strokeStyle = 'rgba(0,0,0,0.25)';
    c.lineWidth = 1.3 * s;
    c.beginPath();
    c.arc(cx, torsoTop + 2.5 * s, 4.5 * s, 0.15 * Math.PI, 0.85 * Math.PI);
    c.stroke();
  } else if (arch === 2) {
    // Scout: chest straps for the backpack
    c.strokeStyle = shade(cloth, -50);
    c.lineWidth = 2.2 * s;
    c.lineCap = 'round';
    c.beginPath();
    c.moveTo(cx - 8 * s, torsoTop + 2 * s);
    c.lineTo(cx - 4 * s, torsoMid + 6 * s);
    c.moveTo(cx + 8 * s, torsoTop + 2 * s);
    c.lineTo(cx + 4 * s, torsoMid + 6 * s);
    c.stroke();
    // sternum strap
    c.lineWidth = 1.4 * s;
    c.beginPath();
    c.moveTo(cx - 5.5 * s, torsoMid + 1 * s);
    c.lineTo(cx + 5.5 * s, torsoMid + 1 * s);
    c.stroke();
  } else {
    // Scribe: canvas apron — A-line panel over the shirt
    c.save();
    c.beginPath();
    c.moveTo(cx - 8 * s, torsoTop + 5 * s);
    c.lineTo(cx + 8 * s, torsoTop + 5 * s);
    c.lineTo(cx + 13 * s, torsoBottom + 5 * s);
    c.quadraticCurveTo(cx, torsoBottom + 8 * s, cx - 13 * s, torsoBottom + 5 * s);
    c.closePath();
    c.fillStyle = '#d8c9a8';
    c.fill();
    c.strokeStyle = OUTLINE;
    c.lineWidth = 1.2 * s;
    c.stroke();
    // neck strap + waist tie
    c.strokeStyle = '#b3a180';
    c.lineWidth = 1.4 * s;
    c.beginPath();
    c.moveTo(cx - 6 * s, torsoTop + 5 * s);
    c.lineTo(cx - 2.5 * s, torsoTop - 1 * s);
    c.moveTo(cx + 6 * s, torsoTop + 5 * s);
    c.lineTo(cx + 2.5 * s, torsoTop - 1 * s);
    c.stroke();
    c.beginPath();
    c.moveTo(cx - 12 * s, torsoMid + 4 * s);
    c.lineTo(cx + 12 * s, torsoMid + 4 * s);
    c.stroke();
    // apron pocket
    c.strokeStyle = 'rgba(0,0,0,0.18)';
    c.lineWidth = 1 * s;
    rr(c, cx - 5 * s, torsoMid + 7 * s, 10 * s, 7 * s, 1.5 * s);
    c.stroke();
    c.restore();
  }

  // belt (hidden under the apron for Scribes)
  if (arch !== 3) {
    const beltY = torsoBottom - 6 * s;
    rr(c, cx - torsoHalfW - 0.2 * s, beltY, torsoHalfW * 2 + 0.4 * s, 4 * s, 1.5 * s);
    c.fillStyle = '#332a20';
    c.fill();
    c.strokeStyle = OUTLINE;
    c.lineWidth = 1 * s;
    c.stroke();
    rr(c, cx - 2.6 * s, beltY - 0.4 * s, 5.2 * s, 4.8 * s, 1.2 * s);
    c.fillStyle = '#8a7a55';
    c.fill();
    c.strokeStyle = 'rgba(0,0,0,0.4)';
    c.lineWidth = 0.8 * s;
    c.stroke();
  }

  // scarf (a light garnish on ~1/8 of adventurers)
  if (a.wearsScarf) {
    c.save();
    c.fillStyle = a.scarfColor;
    c.strokeStyle = OUTLINE;
    c.lineWidth = 1.1 * s;
    rr(c, cx - 10 * s, shoulderY - 1.5 * s, 20 * s, 5.5 * s, 2.8 * s);
    c.fill();
    c.stroke();
    // short hanging end
    c.beginPath();
    c.moveTo(cx + dir * 5 * s, shoulderY + 3.5 * s);
    c.lineTo(cx + dir * 9.5 * s, shoulderY + 4 * s);
    c.lineTo(cx + dir * 8.5 * s, shoulderY + 13 * s);
    c.lineTo(cx + dir * 4.5 * s, shoulderY + 12.5 * s);
    c.closePath();
    c.fillStyle = shade(a.scarfColor, -18);
    c.fill();
    c.stroke();
    c.restore();
  }

  // --- arms: far arm behind, near arm in front; hands are skin ---
  const armSwing = walking ? swing * 2.3 * s : working ? Math.sin(ts / 170 + a.phase) * 1.1 * s : Math.sin(ts / 950 + a.phase) * 0.4 * s;
  const drawArm = (side, far) => {
    const sx = cx + side * 12.8 * s;
    const sy = shoulderY + 1.5 * s;
    let hx = cx + side * 18.2 * s;
    let hy = sy + 13.5 * s - side * armSwing;
    if (working && side === dir) {
      // near hand lifts to chest height to hold the prop
      hx = cx + dir * 13.5 * s;
      hy = shoulderY + 9.5 * s;
    }
    c.strokeStyle = OUTLINE;
    c.lineWidth = 7 * s;
    c.lineCap = 'round';
    c.beginPath();
    c.moveTo(sx, sy);
    c.lineTo(hx, hy);
    c.stroke();
    c.strokeStyle = far ? clothDark : cloth;
    c.lineWidth = 4.8 * s;
    c.beginPath();
    c.moveTo(sx, sy);
    c.lineTo(hx, hy);
    c.stroke();
    // cuff
    c.fillStyle = clothDark;
    c.beginPath();
    c.arc(hx, hy, 3.4 * s, 0, TAU);
    c.fill();
    // hand
    c.fillStyle = skin;
    c.beginPath();
    c.arc(hx, hy, 2.9 * s, 0, TAU);
    c.fill();
    c.strokeStyle = OUTLINE;
    c.lineWidth = 0.9 * s;
    c.stroke();
    return { hx, hy };
  };
  // far arm first (behind the torso edge), then near arm
  const farHand = drawArm(-dir, true);
  // (torso was already filled above; the far arm overlaps its edge for depth)

  // --- held prop in the near hand ---
  const nearHand = drawArm(dir, false);
  if (working || walking) {
    drawProp(c, arch, nearHand.hx, nearHand.hy, s, dir, meta.color, working, ts, a);
  }

  // --- head ---
  // ears
  for (const side of [-1, 1]) {
    c.fillStyle = skin;
    c.beginPath();
    c.arc(cx + side * headR * 0.95, headY + 1.8 * s, 3 * s, 0, TAU);
    c.fill();
    c.strokeStyle = OUTLINE;
    c.lineWidth = 1.1 * s;
    c.stroke();
  }
  // face
  c.beginPath();
  c.arc(cx, headY, headR, 0, TAU);
  c.fillStyle = skin;
  c.fill();
  c.strokeStyle = OUTLINE;
  c.lineWidth = 1.4 * s;
  c.stroke();

  // long hair side panels (behind the face edges, drawn now so the face sits on top)
  if (hairStyle === 2) {
    c.save();
    c.fillStyle = hair;
    c.strokeStyle = OUTLINE;
    c.lineWidth = 1.1 * s;
    for (const side of [-1, 1]) {
      rr(c, cx + side * (headR - 2.5 * s) - (side < 0 ? 4.5 * s : 0), headY - 2 * s, 4.5 * s, headR + 10 * s, 2.2 * s);
      c.fill();
      c.stroke();
    }
    c.restore();
  }

  // hair (clipped to the skull)
  c.save();
  c.beginPath();
  c.arc(cx, headY, headR - 0.4 * s, 0, TAU);
  c.clip();
  c.fillStyle = hair;
  if (hairStyle === 3) {
    // spiky crop
    c.beginPath();
    c.moveTo(cx - headR, headY - 1 * s);
    for (let i = 0; i <= 6; i++) {
      const t = i / 6;
      const px = cx - headR + t * headR * 2;
      const py = headY - (i % 2 ? 8.5 : 4.5) * s;
      c.lineTo(px, py);
    }
    c.lineTo(cx + headR, headY - headR - 2 * s);
    c.lineTo(cx - headR, headY - headR - 2 * s);
    c.closePath();
    c.fill();
  } else if (hairStyle === 4) {
    // side part — swept fringe
    c.beginPath();
    c.moveTo(cx - headR, headY - 2 * s);
    c.quadraticCurveTo(cx - headR * 0.4, headY - 9 * s, cx + dir * 2 * s, headY - 6.5 * s);
    c.quadraticCurveTo(cx + headR * 0.6, headY - 4.5 * s, cx + headR, headY - 5 * s);
    c.lineTo(cx + headR, headY - headR - 2 * s);
    c.lineTo(cx - headR, headY - headR - 2 * s);
    c.closePath();
    c.fill();
  } else {
    // neat crop (styles 0, 1 and the Scribe bun base)
    c.beginPath();
    c.moveTo(cx - headR, headY - 1.6 * s);
    c.quadraticCurveTo(cx - 7.5 * s, headY - 6.8 * s, cx - 4.2 * s, headY - 3.8 * s);
    c.quadraticCurveTo(cx - 1 * s, headY - 2.2 * s, cx + 0.6 * s, headY - 5.2 * s);
    c.quadraticCurveTo(cx + 3.6 * s, headY - 2.6 * s, cx + headR, headY - 3.4 * s);
    c.lineTo(cx + headR, headY - headR - 2 * s);
    c.lineTo(cx - headR, headY - headR - 2 * s);
    c.closePath();
    c.fill();
  }
  c.restore();

  // curly top clusters (style 1) sit above the clip
  if (hairStyle === 1) {
    c.save();
    c.fillStyle = hair;
    c.strokeStyle = OUTLINE;
    c.lineWidth = 1 * s;
    for (const [dx, dy, r] of [[-7, -9, 4.6], [-1, -11.5, 5], [5.5, -9.5, 4.4], [9.5, -5.5, 3.6]]) {
      c.beginPath();
      c.arc(cx + dx * s, headY + dy * s, r * s, 0, TAU);
      c.fill();
      c.stroke();
    }
    c.restore();
  }

  // Scribe bun on top
  if (arch === 3) {
    c.save();
    c.fillStyle = hair;
    c.strokeStyle = OUTLINE;
    c.lineWidth = 1.2 * s;
    c.beginPath();
    c.arc(cx - dir * 2 * s, headY - headR - 2.5 * s, 5.5 * s, 0, TAU);
    c.fill();
    c.stroke();
    c.strokeStyle = shade(hair, 30);
    c.lineWidth = 1.2 * s;
    c.beginPath();
    c.arc(cx - dir * 2 * s, headY - headR - 2.5 * s, 5.5 * s, -0.6, 1.4);
    c.stroke();
    c.restore();
  }

  // cheeks
  c.fillStyle = 'rgba(214,105,105,0.24)';
  for (const side of [-1, 1]) {
    c.beginPath();
    c.arc(cx + side * 7.2 * s, headY + 4.8 * s, 2.3 * s, 0, TAU);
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
    let lookX = dir * 0.8 * s;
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
  c.fillStyle = 'rgba(120,70,45,0.30)';
  c.beginPath();
  c.arc(cx, headY + 3.6 * s, 0.9 * s, 0, TAU);
  c.fill();
  if (dozing) {
    c.fillStyle = 'rgba(90,48,32,0.5)';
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

  // --- archetype headgear / signature ---
  if (arch === 0) {
    // Scholar: round glasses
    c.save();
    c.strokeStyle = '#2a2622';
    c.lineWidth = 1.3 * s;
    c.fillStyle = 'rgba(200,225,255,0.10)';
    for (const ex of [eyeX1, eyeX2]) {
      c.beginPath();
      c.arc(ex, eyeY, 4.4 * s, 0, TAU);
      c.fill();
      c.stroke();
    }
    c.beginPath();
    c.moveTo(eyeX1 + 4.4 * s, eyeY);
    c.lineTo(eyeX2 - 4.4 * s, eyeY);
    c.stroke();
    c.beginPath();
    c.moveTo(eyeX1 - 4.4 * s, eyeY);
    c.lineTo(cx - headR + 1 * s, eyeY - 1 * s);
    c.moveTo(eyeX2 + 4.4 * s, eyeY);
    c.lineTo(cx + headR - 1 * s, eyeY - 1 * s);
    c.stroke();
    c.restore();
  } else if (arch === 1) {
    // Artificer: beanie with a folded brim
    c.save();
    const beanie = a.hat || HATS[0];
    c.fillStyle = beanie;
    c.strokeStyle = OUTLINE;
    c.lineWidth = 1.3 * s;
    c.beginPath();
    c.arc(cx, headY - 1.5 * s, headR + 1.2 * s, Math.PI, TAU);
    c.closePath();
    c.fill();
    c.stroke();
    rr(c, cx - headR - 1.2 * s, headY - 5.5 * s, (headR + 1.2 * s) * 2, 5 * s, 2.4 * s);
    c.fillStyle = shade(beanie, 26);
    c.fill();
    c.stroke();
    c.restore();
  } else if (arch === 2) {
    // Scout: cap with a brim facing the walking direction
    c.save();
    const cap = a.hat || HATS[2];
    c.fillStyle = cap;
    c.strokeStyle = OUTLINE;
    c.lineWidth = 1.3 * s;
    c.beginPath();
    c.arc(cx, headY - 1.5 * s, headR + 0.8 * s, Math.PI, TAU);
    c.closePath();
    c.fill();
    c.stroke();
    // brim
    c.beginPath();
    c.ellipse(cx + dir * headR * 0.75, headY - 3.5 * s, headR * 0.85, 3 * s, dir * 0.12, 0, TAU);
    c.fillStyle = shade(cap, -20);
    c.fill();
    c.stroke();
    // button
    c.fillStyle = shade(cap, 30);
    c.beginPath();
    c.arc(cx, headY - headR - 1.2 * s, 1.6 * s, 0, TAU);
    c.fill();
    c.restore();
  }

  // sleepy z's
  if (dozing) {
    const zt = (ts / 1400 + a.phase) % 1;
    c.save();
    c.font = `italic 700 ${Math.max(11, Math.round(13 * s))}px ui-sans-serif, system-ui, sans-serif`;
    c.fillStyle = `rgba(240,230,210,${0.5 * (1 - zt)})`;
    c.fillText('z', cx + 16 * s + zt * 8 * s, headY - 10 * s - zt * 14 * s);
    if (zt > 0.3) {
      c.font = `italic 700 ${Math.max(13, Math.round(16 * s))}px ui-sans-serif, system-ui, sans-serif`;
      c.fillStyle = `rgba(240,230,210,${0.4 * (1 - zt)})`;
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
    const headTop = headY - headR - (arch === 1 || arch === 2 ? 6 * s : arch === 3 ? 9 * s : 2 * s);
    const by = Math.min(torsoTop, headTop) - bh - 12 * s + bob2;
    c.globalAlpha = alpha;
    rr(c, bx, by, bw, bh, 7 * s);
    c.fillStyle = 'rgba(14,18,26,0.94)';
    c.fill();
    c.strokeStyle = rgba(meta.color, 0.8);
    c.lineWidth = 1.3 * s;
    c.stroke();
    c.beginPath();
    c.moveTo(cx - 5 * s, by + bh - 0.5);
    c.lineTo(cx, by + bh + 6 * s);
    c.lineTo(cx + 5 * s, by + bh - 0.5);
    c.closePath();
    c.fillStyle = 'rgba(14,18,26,0.94)';
    c.fill();
    c.fillStyle = '#f2ede2';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText(text, bx + bw / 2, by + bh / 2 + 1);
    c.restore();
  }
}

// Small held props — the RPG garnish lives here, not in spell effects.
function drawProp(c, arch, hx, hy, s, dir, stationColor, working, ts, a) {
  c.save();
  c.translate(hx, hy);
  if (working) c.rotate(dir * 0.12);

  if (arch === 0) {
    // open book
    c.strokeStyle = OUTLINE;
    c.lineWidth = 1 * s;
    c.fillStyle = '#7a4a32';
    rr(c, -9 * s, -6 * s, 18 * s, 12 * s, 1.5 * s);
    c.fill();
    c.stroke();
    c.fillStyle = '#f5eeda';
    c.beginPath();
    c.moveTo(-7.5 * s, -4.6 * s);
    c.quadraticCurveTo(-3.8 * s, -6 * s, 0, -4.6 * s);
    c.lineTo(0, 4.2 * s);
    c.quadraticCurveTo(-3.8 * s, 3 * s, -7.5 * s, 4.4 * s);
    c.closePath();
    c.fill();
    c.beginPath();
    c.moveTo(7.5 * s, -4.6 * s);
    c.quadraticCurveTo(3.8 * s, -6 * s, 0, -4.6 * s);
    c.lineTo(0, 4.2 * s);
    c.quadraticCurveTo(3.8 * s, 3 * s, 7.5 * s, 4.4 * s);
    c.closePath();
    c.fill();
    c.strokeStyle = 'rgba(0,0,0,0.20)';
    c.lineWidth = 0.8 * s;
    for (const lx of [-5, -2.5, 2.5, 5]) {
      c.beginPath();
      c.moveTo(lx * s, -2.6 * s);
      c.lineTo(lx * s, 2.4 * s);
      c.stroke();
    }
  } else if (arch === 1) {
    // tablet with a softly lit screen
    c.strokeStyle = OUTLINE;
    c.lineWidth = 1 * s;
    rr(c, -6 * s, -8.5 * s, 12 * s, 17 * s, 2 * s);
    c.fillStyle = '#1a212c';
    c.fill();
    c.stroke();
    rr(c, -4.4 * s, -7 * s, 8.8 * s, 14 * s, 1.2 * s);
    c.fillStyle = working ? rgba(stationColor, 0.55) : 'rgba(120,150,190,0.25)';
    c.fill();
    if (working) {
      c.fillStyle = 'rgba(255,255,255,0.35)';
      c.fillRect(-3 * s, -5 * s, 6 * s, 1.2 * s);
      c.fillRect(-3 * s, -2.4 * s, 4.4 * s, 1.2 * s);
      c.fillRect(-3 * s, 0.2 * s, 5.2 * s, 1.2 * s);
    }
  } else if (arch === 2) {
    // rolled map
    c.strokeStyle = OUTLINE;
    c.lineWidth = 1 * s;
    rr(c, -8 * s, -2.6 * s, 16 * s, 5.2 * s, 2.6 * s);
    c.fillStyle = '#d9c49a';
    c.fill();
    c.stroke();
    c.fillStyle = '#b3986a';
    c.beginPath();
    c.ellipse(8 * s, 0, 1.6 * s, 2.6 * s, 0, 0, TAU);
    c.fill();
    c.stroke();
    // ribbon band
    c.fillStyle = '#a8574f';
    c.fillRect(-3 * s, -2.6 * s, 2.4 * s, 5.2 * s);
  } else {
    // clipboard + pen
    c.strokeStyle = OUTLINE;
    c.lineWidth = 1 * s;
    rr(c, -5.5 * s, -7.5 * s, 11 * s, 15 * s, 1.5 * s);
    c.fillStyle = '#b98d5e';
    c.fill();
    c.stroke();
    rr(c, -4.2 * s, -5.8 * s, 8.4 * s, 12 * s, 1 * s);
    c.fillStyle = '#f2ead6';
    c.fill();
    c.fillStyle = '#8a8f98';
    rr(c, -2 * s, -8.4 * s, 4 * s, 2.4 * s, 1 * s);
    c.fill();
    c.strokeStyle = 'rgba(0,0,0,0.25)';
    c.lineWidth = 0.8 * s;
    for (const ly of [-3, 0, 3]) {
      c.beginPath();
      c.moveTo(-2.8 * s, ly * s);
      c.lineTo(2.8 * s, ly * s);
      c.stroke();
    }
    // pen
    c.strokeStyle = '#3a4a5a';
    c.lineWidth = 1.4 * s;
    c.lineCap = 'round';
    c.beginPath();
    c.moveTo(4.5 * s, -4 * s);
    c.lineTo(7 * s, 3.5 * s);
    c.stroke();
  }

  // a soft warm pool of "work light" at the prop while working — a garnish, not a spell
  if (working) {
    c.globalCompositeOperation = 'lighter';
    const g = c.createRadialGradient(0, 0, 0, 0, 0, 15 * s);
    g.addColorStop(0, 'rgba(255,225,170,0.16)');
    g.addColorStop(1, 'rgba(255,225,170,0)');
    c.fillStyle = g;
    c.beginPath();
    c.arc(0, 0, 15 * s, 0, TAU);
    c.fill();
  }
  c.restore();
}

// ---------------------------------------------------------------------------
// Sparks — small crisp activity dots, not magic flares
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
    size: (1 + Math.random() * 1.4) * layout.u,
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
    const r = p.size * (0.8 + alpha * 0.4);
    c.globalAlpha = alpha * 0.9;
    c.fillStyle = p.color;
    c.beginPath();
    c.arc(p.x, p.y, r, 0, TAU);
    c.fill();
    c.globalAlpha = alpha * 0.5;
    c.fillStyle = '#fff6e0';
    c.beginPath();
    c.arc(p.x, p.y, r * 0.45, 0, TAU);
    c.fill();
  }
  c.globalAlpha = 1;
  c.restore();
}