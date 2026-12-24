// Static background art, layout math and small shared drawing helpers.
//
// Art direction (settled 2026-12-24): crisp modern indie RPG — clean flat
// vector shapes, strong silhouettes, a tight warm palette. The room is a
// grounded, lived-in workspace: painted walls, wood floor, real desks and
// monitors, mugs, books, string lights and a rug. Modern tech stays; the
// fantasy is dialled back to a light garnish (station signs, warm light).

export const TAU = Math.PI * 2;

export const STATION_META = {
  library: { label: "Sage's Library", color: '#10b981' },
  code: { label: 'Runesmith Forge', color: '#f59e0b' },
  browse: { label: 'Scrying Spire', color: '#ec4899' },
  notion: { label: 'Owl Post', color: '#3b82f6' },
  ops: { label: 'Arcane Engine', color: '#8b5cf6' },
};
export const STATION_IDS = Object.keys(STATION_META);

export const SLOT_OFFSETS = [
  [0, 0],
  [-40, 6],
  [40, 6],
  [-76, 14],
  [76, 14],
  [-18, 48],
  [18, 48],
  [-58, 48],
  [58, 48],
  [-96, 50],
  [96, 50],
  [-36, 88],
  [0, 88],
  [36, 88],
];

// --- Tight room palette -----------------------------------------------------
const C = {
  wallTop: '#232833',
  wallBottom: '#2c323e',
  wainscot: '#3a3128',
  wainscotHi: '#4a3e31',
  baseboard: '#241d16',
  floorTop: '#57422d',
  floorBottom: '#2f2117',
  floorSeam: 'rgba(0,0,0,0.20)',
  woodDark: '#33241663',
  woodDeep: '#2c1f13',
  woodMid: '#5b4227',
  woodLight: '#7c5c37',
  woodEdge: 'rgba(255,225,180,0.10)',
  rugMain: '#a2593b',
  rugDark: '#7f4229',
  rugLight: '#b96a45',
  rugBorder: '#e7d6b6',
  rugAccent: '#3f6f6a',
  metal: '#98a2b0',
  metalDark: '#5c6673',
  metalDeep: '#39414c',
  screen: '#0a1524',
  screenEdge: '#101c2e',
  warm: '#ffd9a0',
  warmDim: 'rgba(255,205,140,',
  cream: '#f0e6d2',
  paper: '#e9dcc2',
  pot: '#b5643c',
  potDark: '#8a4a2c',
  leaf: '#41815a',
  leafDark: '#2d5c40',
  leafLight: '#57a06f',
  ink: '#1b2027',
};

const BOOK_COLORS = [
  '#c2410c', '#b45309', '#0f766e', '#1d4ed8', '#7e22ce', '#be123c',
  '#a16207', '#15803d', '#64748b', '#9a3412', '#0369a1', '#b91c1c',
];

export function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

export function rgba(hex, alpha) {
  const clean = String(hex || '#ffffff').replace('#', '');
  const full = clean.length === 3 ? clean.split('').map((ch) => ch + ch).join('') : clean.padEnd(6, '0').slice(0, 6);
  const num = parseInt(full, 16) || 0;
  return `rgba(${(num >> 16) & 255},${(num >> 8) & 255},${num & 255},${alpha})`;
}

export function rr(c, x, y, w, h, r) {
  const radius = Math.max(0, Math.min(r, w / 2, h / 2));
  c.beginPath();
  c.moveTo(x + radius, y);
  c.arcTo(x + w, y, x + w, y + h, radius);
  c.arcTo(x + w, y + h, x, y + h, radius);
  c.arcTo(x, y + h, x, y, radius);
  c.arcTo(x, y, x + w, y, radius);
  c.closePath();
}

export function mulberry32(seed) {
  let a = seed | 0;
  return function next() {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function computeLayout(w, h) {
  const u = clamp(Math.min(w / 1400, h / 820), 0.6, 1.25);
  const cs = clamp(u * 1.35, 0.82, 1.65);
  const wallY = h * 0.46;
  const floorH = h - wallY;
  const opsDeskY = wallY + floorH * 0.2;
  const stations = {
    library: { x: w * 0.13, y: h * 0.655, glowX: w * 0.115, glowY: wallY - 175 * u },
    code: { x: w * 0.32, y: h * 0.64, glowX: w * 0.322, glowY: wallY - 145 * u },
    browse: { x: w * 0.55, y: h * 0.605, glowX: w * 0.55, glowY: wallY - 195 * u },
    notion: { x: w * 0.755, y: h * 0.64, glowX: w * 0.75, glowY: wallY - 150 * u },
    ops: { x: w * 0.88, y: h * 0.79, glowX: w * 0.90, glowY: opsDeskY - 64 * u },
  };
  // Rug geometry (mirrors drawRug). Resting spots sit in a pentagon on the inner rug,
  // spaced wide enough that two resting adventurers never stack on each other.
  const rugCx = w * 0.54;
  const rugCy = wallY + floorH * 0.62;
  const rugRx = Math.min(w * 0.275, 470 * u);
  const rugRy = floorH * 0.27;
  const lounge = Array.from({ length: 5 }, (_, k) => {
    const angle = (k * TAU) / 5;
    return {
      x: rugCx + rugRx * 0.72 * Math.cos(angle),
      y: rugCy + rugRy * 0.72 * Math.sin(angle),
    };
  });
  // Overflow resting spots along the floor edges once all five rug seats are claimed.
  const overflowLounge = [
    { x: w * 0.27, y: wallY + floorH * 0.44 },
    { x: w * 0.82, y: wallY + floorH * 0.44 },
    { x: w * 0.24, y: wallY + floorH * 0.72 },
    { x: w * 0.33, y: wallY + floorH * 0.92 },
    { x: w * 0.45, y: wallY + floorH * 0.96 },
    { x: w * 0.57, y: wallY + floorH * 0.96 },
    { x: w * 0.69, y: wallY + floorH * 0.95 },
    { x: w * 0.80, y: wallY + floorH * 0.76 },
    { x: w * 0.92, y: wallY + floorH * 0.94 },
  ];
  const restSpots = [...lounge, ...overflowLounge];
  const clock = { x: w * 0.43, y: wallY - 235 * u, r: Math.max(14, 24 * u) };
  const catHome = { x: w * 0.70, y: wallY + floorH * 0.82 };
  return { w, h, u, cs, wallY, floorH, opsDeskY, stations, lounge, restSpots, clock, catHome };
}

export function slotPosition(layout, stationId, idx) {
  const st = layout.stations[stationId] || layout.stations.code;
  const off = SLOT_OFFSETS[idx % SLOT_OFFSETS.length];
  return { x: st.x + off[0] * layout.cs, y: st.y + off[1] * layout.cs };
}

// ---------------------------------------------------------------------------
// Background scene
// ---------------------------------------------------------------------------

export function renderBackground(layout, scale) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(layout.w * scale));
  canvas.height = Math.max(1, Math.round(layout.h * scale));
  const c = canvas.getContext('2d');
  c.setTransform(scale, 0, 0, scale, 0, 0);
  drawScene(c, layout);
  return canvas;
}

// A clean modern station sign: a small plate with the station name and a colored
// accent bar. This is the "light garnish" that keeps the RPG identity grounded.
function sign(c, text, cx, cy, u, accent) {
  c.save();
  c.font = `700 ${Math.max(9, 10.5 * u)}px ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif`;
  const tw = c.measureText(text).width;
  const pw = tw + 26 * u;
  const ph = 20 * u;
  const x = cx - pw / 2;
  const y = cy - ph / 2;
  // soft drop shadow
  c.fillStyle = 'rgba(0,0,0,0.30)';
  rr(c, x + 1.5 * u, y + 2 * u, pw, ph, 5 * u);
  c.fill();
  // plate
  const g = c.createLinearGradient(0, y, 0, y + ph);
  g.addColorStop(0, '#20262f');
  g.addColorStop(1, '#171c24');
  c.fillStyle = g;
  rr(c, x, y, pw, ph, 5 * u);
  c.fill();
  c.strokeStyle = 'rgba(255,255,255,0.10)';
  c.lineWidth = Math.max(1, u);
  c.stroke();
  // accent bar on the left
  c.fillStyle = accent;
  rr(c, x + 6 * u, y + 5 * u, 4 * u, ph - 10 * u, 2 * u);
  c.fill();
  // label
  c.fillStyle = C.cream;
  c.textAlign = 'left';
  c.textBaseline = 'middle';
  c.fillText(text, x + 16 * u, cy + 0.5 * u);
  c.restore();
}

function drawScene(c, layout) {
  const { w, h, u, wallY, floorH } = layout;
  const rnd = mulberry32(20261224);

  drawWalls(c, layout);
  drawFloor(c, layout);
  drawWallDecor(c, layout, rnd);
  drawStringLights(c, layout);
  drawBookshelf(c, layout, rnd);
  drawWindow(c, layout, rnd);
  drawMailSorter(c, layout, rnd);
  drawPlant(c, layout, w * 0.665, wallY + floorH * 0.17, 1.0);
  drawPlant(c, layout, w * 0.045, wallY + floorH * 0.5, 0.7);
  drawRug(c, layout);
  drawCodeDesk(c, layout, rnd);
  drawOpsDesk(c, layout, rnd);

  // Soft vignette to focus the centre and give the room depth.
  const vg = c.createRadialGradient(
    w * 0.52, h * 0.54, Math.min(w, h) * 0.28,
    w * 0.52, h * 0.54, Math.max(w, h) * 0.8,
  );
  vg.addColorStop(0, 'rgba(0,0,0,0)');
  vg.addColorStop(1, 'rgba(0,0,0,0.42)');
  c.fillStyle = vg;
  c.fillRect(0, 0, w, h);
}

function drawWalls(c, layout) {
  const { w, u, wallY } = layout;

  // Painted upper wall with a gentle vertical gradient.
  let g = c.createLinearGradient(0, 0, 0, wallY);
  g.addColorStop(0, C.wallTop);
  g.addColorStop(1, C.wallBottom);
  c.fillStyle = g;
  c.fillRect(0, 0, w, wallY + 2);

  // Faint horizontal plaster banding for a lived-in feel (very subtle).
  c.fillStyle = 'rgba(255,255,255,0.012)';
  for (let y = 0; y < wallY; y += 46 * u) {
    c.fillRect(0, y, w, 1);
  }

  // Wood wainscot on the lower wall.
  const wainsY = wallY - 96 * u;
  c.fillStyle = C.wainscot;
  c.fillRect(0, wainsY, w, 96 * u);
  c.fillStyle = C.wainscotHi;
  c.fillRect(0, wainsY, w, 2.5 * u);
  const panelW = 74 * u;
  for (let x = 0; x < w; x += panelW) {
    c.strokeStyle = 'rgba(0,0,0,0.28)';
    c.lineWidth = Math.max(1, u);
    c.beginPath();
    c.moveTo(x, wainsY + 7 * u);
    c.lineTo(x, wallY);
    c.stroke();
    c.strokeStyle = 'rgba(255,220,170,0.05)';
    c.beginPath();
    c.moveTo(x + 2 * u, wainsY + 9 * u);
    c.lineTo(x + 2 * u, wallY - 2 * u);
    c.stroke();
  }

  // Baseboard where wall meets floor.
  c.fillStyle = C.baseboard;
  c.fillRect(0, wallY - 9 * u, w, 11 * u);
  c.fillStyle = 'rgba(255,225,180,0.10)';
  c.fillRect(0, wallY - 9 * u, w, 1.5 * u);
}

function drawFloor(c, layout) {
  const { w, h, u, wallY, floorH } = layout;

  let g = c.createLinearGradient(0, wallY, 0, h);
  g.addColorStop(0, C.floorTop);
  g.addColorStop(1, C.floorBottom);
  c.fillStyle = g;
  c.fillRect(0, wallY, w, floorH);

  c.save();
  c.beginPath();
  c.rect(0, wallY, w, floorH);
  c.clip();

  // Perspective plank seams converging toward a vanishing point above the room.
  const vp = { x: w * 0.52, y: wallY - 200 * u };
  c.strokeStyle = C.floorSeam;
  c.lineWidth = Math.max(1, 1.2 * u);
  const seams = 24;
  for (let i = 0; i <= seams; i++) {
    const bx = -w * 0.7 + (w * 2.4 * i) / seams;
    c.beginPath();
    c.moveTo(vp.x, vp.y);
    c.lineTo(bx, h + 4);
    c.stroke();
  }
  // Horizontal plank breaks.
  c.strokeStyle = 'rgba(0,0,0,0.10)';
  for (const f of [0.18, 0.38, 0.6, 0.82]) {
    const y = wallY + floorH * f;
    c.beginPath();
    c.moveTo(0, y);
    c.lineTo(w, y);
    c.stroke();
  }

  // Warm pooled light in the middle of the room (from the string lights / lamps).
  g = c.createRadialGradient(
    w * 0.54, wallY + floorH * 0.5, 10,
    w * 0.54, wallY + floorH * 0.5, Math.max(w, h) * 0.42,
  );
  g.addColorStop(0, 'rgba(255,205,140,0.08)');
  g.addColorStop(1, 'rgba(255,205,140,0)');
  c.fillStyle = g;
  c.fillRect(0, wallY, w, floorH);
  c.restore();
}

// Framed pictures, a corkboard and a small wall shelf — grounded wall interest
// in place of the old fantasy banners.
function drawWallDecor(c, layout, rnd) {
  const { w, u, wallY } = layout;

  const frame = (cx, cy, fw, fh, draw) => {
    c.save();
    c.fillStyle = 'rgba(0,0,0,0.25)';
    rr(c, cx - fw / 2 + 2 * u, cy - fh / 2 + 3 * u, fw, fh, 3 * u);
    c.fill();
    c.fillStyle = C.woodMid;
    rr(c, cx - fw / 2, cy - fh / 2, fw, fh, 3 * u);
    c.fill();
    c.strokeStyle = C.woodDeep;
    c.lineWidth = Math.max(1, 1.4 * u);
    c.stroke();
    // mat
    c.fillStyle = '#20262e';
    rr(c, cx - fw / 2 + 5 * u, cy - fh / 2 + 5 * u, fw - 10 * u, fh - 10 * u, 2 * u);
    c.fill();
    draw(cx, cy, fw - 14 * u, fh - 14 * u);
    c.restore();
  };

  // Two small framed abstract prints on the left/centre wall.
  frame(w * 0.185, wallY - 250 * u, 62 * u, 78 * u, (x, y, fw, fh) => {
    const g = c.createLinearGradient(0, y - fh / 2, 0, y + fh / 2);
    g.addColorStop(0, '#27405c');
    g.addColorStop(1, '#16273c');
    c.fillStyle = g;
    c.fillRect(x - fw / 2, y - fh / 2, fw, fh);
    // simple mountain + moon motif
    c.fillStyle = '#3d5a7a';
    c.beginPath();
    c.moveTo(x - fw / 2, y + fh / 2);
    c.lineTo(x - fw * 0.1, y - fh * 0.05);
    c.lineTo(x + fw * 0.2, y + fh * 0.2);
    c.lineTo(x + fw / 2, y - fh * 0.1);
    c.lineTo(x + fw / 2, y + fh / 2);
    c.closePath();
    c.fill();
    c.fillStyle = '#e8d9b0';
    c.beginPath();
    c.arc(x + fw * 0.22, y - fh * 0.24, fw * 0.12, 0, TAU);
    c.fill();
  });

  frame(w * 0.635, wallY - 268 * u, 54 * u, 66 * u, (x, y, fw, fh) => {
    c.fillStyle = '#233043';
    c.fillRect(x - fw / 2, y - fh / 2, fw, fh);
    c.strokeStyle = '#4a7a6a';
    c.lineWidth = Math.max(1.5, 2.4 * u);
    c.lineCap = 'round';
    c.beginPath();
    c.moveTo(x - fw * 0.3, y + fh * 0.2);
    c.quadraticCurveTo(x, y - fh * 0.3, x + fw * 0.3, y + fh * 0.1);
    c.stroke();
  });

  // Corkboard with sticky notes above the code desk area.
  const cbx = w * 0.30;
  const cby = wallY - 232 * u;
  const cbw = 120 * u;
  const cbh = 84 * u;
  c.save();
  c.fillStyle = 'rgba(0,0,0,0.25)';
  rr(c, cbx - cbw / 2 + 2 * u, cby - cbh / 2 + 3 * u, cbw, cbh, 4 * u);
  c.fill();
  c.fillStyle = '#6b4f33';
  rr(c, cbx - cbw / 2, cby - cbh / 2, cbw, cbh, 4 * u);
  c.fill();
  c.fillStyle = '#c9a86a';
  rr(c, cbx - cbw / 2 + 5 * u, cby - cbh / 2 + 5 * u, cbw - 10 * u, cbh - 10 * u, 2 * u);
  c.fill();
  const notes = ['#f2c14e', '#7fc8a9', '#e88fa9', '#8fb8e8', '#f2e2a0'];
  for (let i = 0; i < 5; i++) {
    const nx = cbx - cbw / 2 + 14 * u + (i % 3) * (cbw * 0.3);
    const ny = cby - cbh / 2 + 16 * u + Math.floor(i / 3) * (cbh * 0.4);
    c.save();
    c.translate(nx, ny);
    c.rotate((rnd() - 0.5) * 0.2);
    c.fillStyle = notes[i % notes.length];
    c.fillRect(-9 * u, -9 * u, 18 * u, 18 * u);
    c.fillStyle = 'rgba(0,0,0,0.18)';
    c.fillRect(-9 * u, -9 * u, 18 * u, 3 * u);
    c.restore();
  }
  c.restore();

  // Small wall shelf with a couple of trinkets, right of the window.
  const sx = w * 0.665;
  const sy = wallY - 210 * u;
  c.save();
  c.fillStyle = C.woodMid;
  rr(c, sx - 40 * u, sy, 80 * u, 6 * u, 2 * u);
  c.fill();
  c.fillStyle = 'rgba(0,0,0,0.25)';
  c.fillRect(sx - 40 * u, sy + 6 * u, 80 * u, 2 * u);
  // tiny books + a small pot
  const tr = ['#be123c', '#0f766e', '#b45309'];
  for (let i = 0; i < 3; i++) {
    c.fillStyle = tr[i];
    c.fillRect(sx - 32 * u + i * 7 * u, sy - 20 * u, 5 * u, 20 * u);
  }
  c.fillStyle = C.pot;
  rr(c, sx + 12 * u, sy - 14 * u, 14 * u, 14 * u, 3 * u);
  c.fill();
  c.fillStyle = C.leaf;
  c.beginPath();
  c.ellipse(sx + 19 * u, sy - 20 * u, 8 * u, 9 * u, 0, 0, TAU);
  c.fill();
  c.restore();
}

function drawStringLights(c, layout) {
  const { w, u } = layout;
  const spans = 5;
  const topY = 20;
  const sag = 32;
  c.lineCap = 'round';
  for (let i = 0; i < spans; i++) {
    const x0 = (w / spans) * i;
    const x1 = (w / spans) * (i + 1);
    const midX = (x0 + x1) / 2;
    c.strokeStyle = 'rgba(10,14,20,0.85)';
    c.lineWidth = 1.5;
    c.beginPath();
    c.moveTo(x0, topY);
    c.quadraticCurveTo(midX, topY + sag * 2, x1, topY);
    c.stroke();
    for (const t of [0.18, 0.36, 0.54, 0.72, 0.88]) {
      const bx = (1 - t) * (1 - t) * x0 + 2 * (1 - t) * t * midX + t * t * x1;
      const by = (1 - t) * (1 - t) * topY + 2 * (1 - t) * t * (topY + sag * 2) + t * t * topY + 4;
      // warm halo
      const gg = c.createRadialGradient(bx, by, 0, bx, by, 20 * u);
      gg.addColorStop(0, 'rgba(255,205,140,0.42)');
      gg.addColorStop(0.5, 'rgba(255,195,120,0.10)');
      gg.addColorStop(1, 'rgba(255,195,120,0)');
      c.fillStyle = gg;
      c.beginPath();
      c.arc(bx, by, 20 * u, 0, TAU);
      c.fill();
      // bulb
      c.fillStyle = '#ffe2ae';
      c.beginPath();
      c.arc(bx, by, 3 * u, 0, TAU);
      c.fill();
      c.fillStyle = 'rgba(255,255,255,0.75)';
      c.beginPath();
      c.arc(bx - 0.9 * u, by - 0.9 * u, 0.9 * u, 0, TAU);
      c.fill();
    }
  }
}

function drawBookshelf(c, layout, rnd) {
  const { w, u, wallY } = layout;
  const bw = Math.max(130, w * 0.16);
  const bx = w * 0.035;
  const bTop = wallY - 300 * u;
  const bBot = wallY + 2 * u;
  const shelfCount = 4;

  // Carcass
  rr(c, bx, bTop, bw, bBot - bTop, 5 * u);
  c.fillStyle = C.woodMid;
  c.fill();
  c.strokeStyle = C.woodDeep;
  c.lineWidth = 2 * u;
  c.stroke();
  // inner back
  const pad = 8 * u;
  const innerX = bx + pad;
  const innerW = bw - pad * 2;
  const innerTop = bTop + pad;
  const innerBottom = bBot - pad * 1.5;
  const cellH = (innerBottom - innerTop) / shelfCount;

  for (let s = 0; s < shelfCount; s++) {
    const sy = innerTop + s * cellH;
    c.fillStyle = '#241a10';
    c.fillRect(innerX, sy, innerW, cellH - 4 * u);
    // books
    let x = innerX + 3 * u;
    while (x < innerX + innerW - 12 * u) {
      const bookW = (7 + rnd() * 9) * u;
      if (x + bookW > innerX + innerW - 3 * u) break;
      const bh = (cellH - 6 * u) * (0.55 + rnd() * 0.36);
      const by = sy + cellH - 4 * u - bh;
      c.fillStyle = BOOK_COLORS[Math.floor(rnd() * BOOK_COLORS.length)];
      c.fillRect(x, by, bookW, bh);
      c.fillStyle = 'rgba(255,255,255,0.13)';
      c.fillRect(x + u, by + 2 * u, Math.max(1, u), bh - 4 * u);
      if (rnd() < 0.4) {
        c.fillStyle = 'rgba(0,0,0,0.24)';
        c.fillRect(x, by + bh * 0.3, bookW, 2 * u);
      }
      x += bookW + (1 + rnd() * 2) * u;
    }
    // a horizontal stack on one shelf for a lived-in look
    if (s === 1) {
      c.fillStyle = '#0f766e';
      c.fillRect(innerX + innerW - 34 * u, sy + cellH - 12 * u, 30 * u, 5 * u);
      c.fillStyle = '#b45309';
      c.fillRect(innerX + innerW - 32 * u, sy + cellH - 17 * u, 26 * u, 5 * u);
    }
    // shelf board
    c.fillStyle = C.woodLight;
    c.fillRect(innerX - 2 * u, sy + cellH - 4 * u, innerW + 4 * u, 4 * u);
    c.fillStyle = 'rgba(255,255,255,0.07)';
    c.fillRect(innerX - 2 * u, sy + cellH - 4 * u, innerW + 4 * u, 1 * u);
  }

  // A small plant + mug on top of the shelf.
  const topY = bTop;
  c.fillStyle = C.pot;
  rr(c, bx + bw * 0.16, topY - 16 * u, 16 * u, 16 * u, 3 * u);
  c.fill();
  c.fillStyle = C.leaf;
  for (const [ang, len] of [[-0.5, 16], [0.1, 20], [0.6, 15]]) {
    c.save();
    c.translate(bx + bw * 0.16 + 8 * u, topY - 16 * u);
    c.rotate(ang);
    c.beginPath();
    c.ellipse(0, -len * u * 0.5, 4 * u, len * u * 0.5, 0, 0, TAU);
    c.fill();
    c.restore();
  }
  // mug
  c.fillStyle = '#3f6f6a';
  rr(c, bx + bw * 0.62, topY - 13 * u, 13 * u, 13 * u, 2.5 * u);
  c.fill();
  c.strokeStyle = '#3f6f6a';
  c.lineWidth = 2 * u;
  c.beginPath();
  c.arc(bx + bw * 0.62 + 14 * u, topY - 6.5 * u, 3.5 * u, -1.2, 1.2);
  c.stroke();

  sign(c, "SAGE'S LIBRARY", bx + bw / 2, bTop - 16 * u, u, STATION_META.library.color);
}

function drawWindow(c, layout, rnd) {
  const { w, u, wallY } = layout;
  const cx = w * 0.55;
  const ww = Math.min(w * 0.185, 270 * u);
  const wh = 210 * u;
  const topY = wallY - 300 * u;
  const bottomY = topY + wh;
  const frameW = 10 * u;

  // Frame
  c.save();
  c.fillStyle = 'rgba(0,0,0,0.25)';
  rr(c, cx - ww / 2 + 2 * u, topY + 3 * u, ww, wh, 6 * u);
  c.fill();
  c.fillStyle = C.woodMid;
  rr(c, cx - ww / 2, topY, ww, wh, 6 * u);
  c.fill();
  c.strokeStyle = C.woodDeep;
  c.lineWidth = 2 * u;
  c.stroke();

  // Time-based sky
  const hour = new Date().getHours();
  const isNight = hour >= 20 || hour < 6;
  const isDusk = hour >= 18 && hour < 20;
  const isDawn = hour >= 6 && hour < 8;

  const ix = cx - ww / 2 + frameW;
  const iy = topY + frameW;
  const iw = ww - frameW * 2;
  const ih = wh - frameW * 2;
  rr(c, ix, iy, iw, ih, 3 * u);
  c.save();
  c.clip();
  
  let g;
  if (isNight) {
    // Night sky — dark blue with stars
    g = c.createLinearGradient(0, iy, 0, iy + ih);
    g.addColorStop(0, '#0a1730');
    g.addColorStop(0.6, '#13294a');
    g.addColorStop(1, '#1d3a5e');
  } else if (isDusk || isDawn) {
    // Dusk/dawn — warm orange to blue
    g = c.createLinearGradient(0, iy, 0, iy + ih);
    g.addColorStop(0, '#1e3a5f');
    g.addColorStop(0.5, '#f97316');
    g.addColorStop(1, '#1d3a5e');
  } else {
    // Daytime — light blue sky
    g = c.createLinearGradient(0, iy, 0, iy + ih);
    g.addColorStop(0, '#60a5fa');
    g.addColorStop(0.6, '#93c5fd');
    g.addColorStop(1, '#dbeafe');
  }
  c.fillStyle = g;
  c.fillRect(ix, iy, iw, ih);

  // stars and moon only at night
  if (isNight) {
    // stars
    for (let i = 0; i < 30; i++) {
      const sx = ix + rnd() * iw;
      const sy = iy + rnd() * ih * 0.7;
      c.fillStyle = `rgba(224,242,254,${(0.25 + rnd() * 0.6).toFixed(2)})`;
      c.beginPath();
      c.arc(sx, sy, (0.5 + rnd() * 1) * Math.max(0.7, u), 0, TAU);
      c.fill();
    }
    // moon
    const mx = cx + iw * 0.24;
    const my = iy + ih * 0.24;
    const mr = 17 * u;
    const mg = c.createRadialGradient(mx, my, mr * 0.4, mx, my, mr * 3);
    mg.addColorStop(0, 'rgba(253,236,170,0.30)');
    mg.addColorStop(1, 'rgba(253,236,170,0)');
    c.fillStyle = mg;
    c.beginPath();
    c.arc(mx, my, mr * 3, 0, TAU);
    c.fill();
    c.fillStyle = '#f6e3a8';
    c.beginPath();
    c.arc(mx, my, mr, 0, TAU);
    c.fill();
    c.fillStyle = 'rgba(190,160,90,0.16)';
    for (const [dx, dy, cr] of [[-0.3, -0.2, 0.2], [0.25, 0.3, 0.15], [0, 0.4, 0.12]]) {
      c.beginPath();
      c.arc(mx + dx * mr, my + dy * mr, cr * mr, 0, TAU);
      c.fill();
    }
  }
  // distant hills / skyline silhouette
  c.fillStyle = '#0c1b30';
  c.beginPath();
  c.moveTo(ix, iy + ih);
  c.lineTo(ix, iy + ih * 0.78);
  c.quadraticCurveTo(ix + iw * 0.25, iy + ih * 0.66, ix + iw * 0.5, iy + ih * 0.78);
  c.quadraticCurveTo(ix + iw * 0.75, iy + ih * 0.9, ix + iw, iy + ih * 0.72);
  c.lineTo(ix + iw, iy + ih);
  c.closePath();
  c.fill();
  // a few lit windows in the silhouette
  c.fillStyle = 'rgba(255,214,140,0.5)';
  for (let i = 0; i < 5; i++) {
    c.fillRect(ix + iw * (0.12 + rnd() * 0.76), iy + ih * (0.8 + rnd() * 0.12), 2 * u, 2 * u);
  }
  c.restore();

  // Mullions (cross frame)
  c.strokeStyle = C.woodMid;
  c.lineWidth = 5 * u;
  c.lineCap = 'butt';
  c.beginPath();
  c.moveTo(cx, iy);
  c.lineTo(cx, iy + ih);
  c.stroke();
  c.beginPath();
  c.moveTo(ix, iy + ih * 0.5);
  c.lineTo(ix + iw, iy + ih * 0.5);
  c.stroke();
  c.strokeStyle = 'rgba(255,255,255,0.06)';
  c.lineWidth = 1 * u;
  c.beginPath();
  c.moveTo(cx - 2.5 * u, iy + 2 * u);
  c.lineTo(cx - 2.5 * u, iy + ih - 2 * u);
  c.stroke();

  // Windowsill
  rr(c, cx - ww / 2 - 10 * u, bottomY, ww + 20 * u, 10 * u, 3 * u);
  c.fillStyle = C.woodLight;
  c.fill();
  c.fillStyle = 'rgba(255,255,255,0.10)';
  c.fillRect(cx - ww / 2 - 8 * u, bottomY, ww + 16 * u, 1.5 * u);

  // small plant on the sill
  c.fillStyle = C.pot;
  rr(c, cx - ww / 2 + 16 * u, bottomY - 12 * u, 12 * u, 12 * u, 2.5 * u);
  c.fill();
  c.fillStyle = C.leaf;
  c.beginPath();
  c.ellipse(cx - ww / 2 + 22 * u, bottomY - 18 * u, 7 * u, 8 * u, 0, 0, TAU);
  c.fill();

  c.restore();

  sign(c, 'SCRYING SPIRE', cx, bottomY + 26 * u, u, STATION_META.browse.color);
}

function drawMailSorter(c, layout, rnd) {
  const { w, u, wallY } = layout;
  const x0 = w * 0.695;
  const x1 = w * 0.805;
  const mw = x1 - x0;
  const mTop = wallY - 240 * u;
  const mH = 190 * u;

  // Backing board
  rr(c, x0, mTop, mw, mH, 5 * u);
  c.fillStyle = C.woodMid;
  c.fill();
  c.strokeStyle = C.woodDeep;
  c.lineWidth = 2 * u;
  c.stroke();

  const pad = 8 * u;
  const gap = 5 * u;
  const cols = 3;
  const rows = 3;
  const cw = (mw - pad * 2 - gap * (cols - 1)) / cols;
  const ch = (mH - pad * 2 - gap * (rows - 1)) / rows;
  for (let r = 0; r < rows; r++) {
    for (let col = 0; col < cols; col++) {
      const bx = x0 + pad + col * (cw + gap);
      const by = mTop + pad + r * (ch + gap);
      rr(c, bx, by, cw, ch, 2 * u);
      c.fillStyle = '#241a10';
      c.fill();
      c.fillStyle = 'rgba(0,0,0,0.32)';
      c.fillRect(bx, by, cw, 4 * u);
      // an envelope or two poking out
      if (rnd() < 0.66) {
        const ew = cw * 0.72;
        const eh = ch * 0.5;
        const ex = bx + (cw - ew) / 2;
        const ey = by + ch - eh - 3 * u;
        c.save();
        c.translate(ex + ew / 2, ey + eh / 2);
        c.rotate((rnd() - 0.5) * 0.22);
        rr(c, -ew / 2, -eh / 2, ew, eh, 1.5 * u);
        c.fillStyle = C.paper;
        c.fill();
        c.strokeStyle = '#b59c78';
        c.lineWidth = 1 * u;
        c.beginPath();
        c.moveTo(-ew / 2, -eh / 2);
        c.lineTo(0, 1 * u);
        c.lineTo(ew / 2, -eh / 2);
        c.stroke();
        if (rnd() < 0.4) {
          c.fillStyle = '#3b82f6';
          c.beginPath();
          c.arc(0, 2.5 * u, 2.2 * u, 0, TAU);
          c.fill();
        }
        c.restore();
      }
    }
  }

  sign(c, 'OWL POST', x0 + mw / 2, wallY + 16 * u, u, STATION_META.notion.color);
}

function drawPlant(c, layout, px, baseY, scale) {
  const { u } = layout;
  const s = scale;
  // shadow
  const g = c.createRadialGradient(px, baseY, 0, px, baseY, 60 * u * s);
  g.addColorStop(0, 'rgba(0,0,0,0.32)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  c.fillStyle = g;
  c.beginPath();
  c.ellipse(px, baseY, 30 * u * s, 8 * u * s, 0, 0, TAU);
  c.fill();

  // leaves
  for (const [ang, len, col] of [
    [-0.85, 44, C.leafDark], [-0.35, 56, C.leaf], [0.15, 50, C.leafLight],
    [0.62, 38, C.leafDark], [-0.1, 38, C.leaf],
  ]) {
    c.save();
    c.translate(px, baseY - 26 * u * s);
    c.rotate(ang);
    c.fillStyle = col;
    c.beginPath();
    c.ellipse(0, -len * u * s * 0.5, 8 * u * s, len * u * s * 0.5, 0, 0, TAU);
    c.fill();
    c.strokeStyle = 'rgba(0,0,0,0.18)';
    c.lineWidth = 1 * u;
    c.beginPath();
    c.moveTo(0, 0);
    c.lineTo(0, -len * u * s * 0.85);
    c.stroke();
    c.restore();
  }

  // pot
  const g2 = c.createLinearGradient(px - 16 * u * s, 0, px + 16 * u * s, 0);
  g2.addColorStop(0, C.potDark);
  g2.addColorStop(0.45, C.pot);
  g2.addColorStop(1, C.potDark);
  c.fillStyle = g2;
  c.beginPath();
  c.moveTo(px - 13 * u * s, baseY - 26 * u * s);
  c.lineTo(px + 13 * u * s, baseY - 26 * u * s);
  c.lineTo(px + 10 * u * s, baseY);
  c.lineTo(px - 10 * u * s, baseY);
  c.closePath();
  c.fill();
  rr(c, px - 15 * u * s, baseY - 30 * u * s, 30 * u * s, 6 * u * s, 2 * u);
  c.fillStyle = C.potDark;
  c.fill();
  c.fillStyle = 'rgba(255,255,255,0.10)';
  c.fillRect(px - 11 * u * s, baseY - 23 * u * s, 3 * u * s, 19 * u * s);
}

function drawRug(c, layout) {
  const { w, u, wallY, floorH } = layout;
  const cx = w * 0.54;
  const cy = wallY + floorH * 0.62;
  const rx = Math.min(w * 0.275, 470 * u);
  const ry = floorH * 0.27;

  // shadow
  c.fillStyle = 'rgba(0,0,0,0.22)';
  c.beginPath();
  c.ellipse(cx, cy + 5 * u, rx + 6 * u, ry + 4 * u, 0, 0, TAU);
  c.fill();

  // base
  const g = c.createRadialGradient(cx, cy, 10, cx, cy, rx);
  g.addColorStop(0, C.rugLight);
  g.addColorStop(0.65, C.rugMain);
  g.addColorStop(1, C.rugDark);
  c.fillStyle = g;
  c.beginPath();
  c.ellipse(cx, cy, rx, ry, 0, 0, TAU);
  c.fill();

  // modern geometric border rings
  c.strokeStyle = rgba(C.rugBorder, 0.55);
  c.lineWidth = 5 * u;
  c.beginPath();
  c.ellipse(cx, cy, rx - 6 * u, ry - 5 * u, 0, 0, TAU);
  c.stroke();
  c.strokeStyle = rgba(C.rugAccent, 0.5);
  c.lineWidth = 3 * u;
  c.beginPath();
  c.ellipse(cx, cy, rx * 0.88, ry * 0.84, 0, 0, TAU);
  c.stroke();

  // simple diamond motif in the centre (subtle, clipped)
  c.save();
  c.beginPath();
  c.ellipse(cx, cy, rx * 0.8, ry * 0.76, 0, 0, TAU);
  c.clip();
  c.strokeStyle = 'rgba(255,235,205,0.10)';
  c.lineWidth = 2 * u;
  const step = 34 * u;
  for (let d = -rx; d <= rx; d += step) {
    c.beginPath();
    c.moveTo(cx + d, cy - ry);
    c.lineTo(cx + d + ry, cy);
    c.lineTo(cx + d, cy + ry);
    c.stroke();
    c.beginPath();
    c.moveTo(cx + d, cy - ry);
    c.lineTo(cx + d - ry, cy);
    c.lineTo(cx + d, cy + ry);
    c.stroke();
  }
  c.restore();

  // fringe on the short edges
  c.strokeStyle = 'rgba(240,230,210,0.35)';
  c.lineWidth = 1.3 * u;
  for (let i = -4; i <= 4; i++) {
    const y = cy + i * ry * 0.16;
    const dxf = Math.sqrt(Math.max(0, 1 - (i * 0.16) ** 2)) * rx;
    c.beginPath();
    c.moveTo(cx - dxf, y);
    c.lineTo(cx - dxf - 6 * u, y + 1.5 * i * u);
    c.stroke();
    c.beginPath();
    c.moveTo(cx + dxf, y);
    c.lineTo(cx + dxf + 6 * u, y + 1.5 * i * u);
    c.stroke();
  }
}

// A modern monitor showing coloured "code" lines. `kind` tweaks the palette so
// the forge desks and the ops desk read differently.
function drawMonitor(c, x, bottom, mw, mh, rnd, u, kind) {
  // stand
  c.fillStyle = C.metalDeep;
  c.fillRect(x + mw / 2 - 3 * u, bottom, 6 * u, 5 * u);
  rr(c, x + mw / 2 - 12 * u, bottom + 4 * u, 24 * u, 3 * u, 1.5 * u);
  c.fill();

  // bezel
  c.fillStyle = '#11161f';
  rr(c, x, bottom - mh, mw, mh, 4 * u);
  c.fill();
  c.strokeStyle = 'rgba(255,255,255,0.10)';
  c.lineWidth = 1 * u;
  c.stroke();

  // screen
  const sx = x + 4 * u;
  const sy = bottom - mh + 4 * u;
  const sw = mw - 8 * u;
  const sh = mh - 12 * u;
  const g = c.createLinearGradient(0, sy, 0, sy + sh);
  if (kind === 'ops') {
    g.addColorStop(0, '#04211c');
    g.addColorStop(1, '#0a3a30');
  } else {
    g.addColorStop(0, '#081527');
    g.addColorStop(1, '#0d2440');
  }
  rr(c, sx, sy, sw, sh, 2 * u);
  c.fillStyle = g;
  c.fill();

  // code / log lines
  c.save();
  rr(c, sx, sy, sw, sh, 2 * u);
  c.clip();
  const colors = kind === 'ops'
    ? ['#34d399', '#6ee7b7', '#a78bfa', '#fbbf24', '#60a5fa']
    : ['#f59e0b', '#34d399', '#60a5fa', '#f472b6', '#a78bfa', '#e2e8f0'];
  const lineH = Math.max(2.4, 4.6 * u);
  for (let ly = sy + 4 * u; ly < sy + sh - 2 * u; ly += lineH + 2.2 * u) {
    if (kind === 'ops' && rnd() < 0.2) continue;
    let lx = sx + 3 * u + Math.floor(rnd() * 3) * 6 * u;
    const segs = 2 + Math.floor(rnd() * 3);
    for (let s = 0; s < segs && lx < sx + sw - 4 * u; s++) {
      const segW = Math.min(sx + sw - 3 * u - lx, (7 + rnd() * 22) * u);
      c.globalAlpha = 0.75;
      c.fillStyle = colors[Math.floor(rnd() * colors.length)];
      c.fillRect(lx, ly, segW, Math.max(1.4, 2 * u));
      lx += segW + 4 * u;
    }
  }
  c.globalAlpha = 1;
  c.restore();

  // a soft screen glow spilling onto the desk
  const glow = c.createRadialGradient(x + mw / 2, bottom - mh / 2, 0, x + mw / 2, bottom - mh / 2, mw * 1.1);
  glow.addColorStop(0, kind === 'ops' ? 'rgba(52,211,153,0.10)' : 'rgba(96,165,250,0.10)');
  glow.addColorStop(1, 'rgba(0,0,0,0)');
  c.fillStyle = glow;
  c.fillRect(x - mw * 0.4, bottom - mh - mw * 0.4, mw * 1.8, mh + mw * 0.8);
}

function drawCodeDesk(c, layout, rnd) {
  const { w, u, wallY } = layout;
  const dx = w * 0.243;
  const dw = w * 0.175;
  const deskY = wallY - 92 * u;
  const legBottom = wallY + 2 * u;

  // legs
  c.fillStyle = C.metalDeep;
  c.fillRect(dx + 8 * u, deskY + 10 * u, 6 * u, legBottom - deskY - 8 * u);
  c.fillRect(dx + dw - 14 * u, deskY + 10 * u, 6 * u, legBottom - deskY - 8 * u);

  // desktop
  let g = c.createLinearGradient(0, deskY, 0, deskY + 12 * u);
  g.addColorStop(0, C.woodLight);
  g.addColorStop(1, C.woodMid);
  rr(c, dx, deskY, dw, 11 * u, 3 * u);
  c.fillStyle = g;
  c.fill();
  c.fillStyle = 'rgba(255,255,255,0.09)';
  c.fillRect(dx + 3 * u, deskY, dw - 6 * u, 1.2 * u);

  // dual monitors
  const mw = dw * 0.42;
  const mh = 62 * u;
  const bottom = deskY - 2 * u;
  drawMonitor(c, dx + dw * 0.06, bottom, mw, mh, rnd, u, 'code');
  drawMonitor(c, dx + dw * 0.52, bottom, mw, mh, rnd, u, 'code');

  // keyboard
  c.fillStyle = '#1a212c';
  rr(c, dx + dw * 0.22, deskY - 3 * u, dw * 0.4, 5 * u, 1.5 * u);
  c.fill();
  c.fillStyle = 'rgba(255,255,255,0.16)';
  for (let i = 0; i < 6; i++) {
    c.fillRect(dx + dw * 0.24 + i * dw * 0.058, deskY - 1.6 * u, 2 * u, 1 * u);
  }

  // mug with a warm highlight
  const mx = dx + dw * 0.7;
  c.fillStyle = '#b5543c';
  rr(c, mx, deskY - 12 * u, 10 * u, 12 * u, 2 * u);
  c.fill();
  c.strokeStyle = '#b5543c';
  c.lineWidth = 2 * u;
  c.beginPath();
  c.arc(mx + 11 * u, deskY - 6 * u, 3.5 * u, -1.2, 1.2);
  c.stroke();
  c.fillStyle = 'rgba(255,255,255,0.20)';
  c.fillRect(mx + 1.5 * u, deskY - 10 * u, 1.5 * u, 8 * u);
  // steam (two soft wisps)
  c.strokeStyle = 'rgba(240,235,220,0.18)';
  c.lineWidth = 1.4 * u;
  c.lineCap = 'round';
  c.beginPath();
  c.moveTo(mx + 4 * u, deskY - 14 * u);
  c.quadraticCurveTo(mx + 2 * u, deskY - 20 * u, mx + 5 * u, deskY - 26 * u);
  c.stroke();

  // desk lamp with a warm pool of light
  const lampX = dx + dw * 0.92;
  const lg = c.createRadialGradient(lampX - 10 * u, deskY - 40 * u, 0, lampX - 10 * u, deskY - 40 * u, 120 * u);
  lg.addColorStop(0, 'rgba(255,205,140,0.20)');
  lg.addColorStop(1, 'rgba(255,205,140,0)');
  c.fillStyle = lg;
  c.fillRect(lampX - 150 * u, deskY - 170 * u, 300 * u, 220 * u);
  c.strokeStyle = C.metalDark;
  c.lineWidth = 2.5 * u;
  c.lineCap = 'round';
  c.beginPath();
  c.moveTo(lampX, deskY - 2 * u);
  c.lineTo(lampX, deskY - 40 * u);
  c.lineTo(lampX - 14 * u, deskY - 54 * u);
  c.stroke();
  const shade = c.createLinearGradient(lampX, deskY - 58 * u, lampX, deskY - 42 * u);
  shade.addColorStop(0, '#f6d78b');
  shade.addColorStop(1, '#c98a2e');
  c.save();
  c.translate(lampX - 16 * u, deskY - 54 * u);
  c.rotate(-0.5);
  c.fillStyle = shade;
  c.beginPath();
  c.moveTo(-5 * u, -8 * u);
  c.lineTo(22 * u, -4.5 * u);
  c.lineTo(22 * u, 4.5 * u);
  c.lineTo(-5 * u, 8 * u);
  c.closePath();
  c.fill();
  c.restore();

  sign(c, 'RUNESMITH FORGE', dx + dw / 2, deskY + 30 * u, u, STATION_META.code.color);
}

function drawOpsDesk(c, layout, rnd) {
  const { w, u, floorH, opsDeskY: deskY } = layout;
  const dx0 = w * 0.82;
  const dx1 = w * 0.992;
  const dw = dx1 - dx0;

  // legs
  const legH = Math.min(floorH * 0.17, 84 * u);
  c.fillStyle = C.metalDeep;
  c.fillRect(dx0 + 8 * u, deskY + 11 * u, 7 * u, legH);
  c.fillRect(dx1 - 15 * u, deskY + 11 * u, 7 * u, legH);

  // desktop
  let g = c.createLinearGradient(0, deskY, 0, deskY + 13 * u);
  g.addColorStop(0, C.woodMid);
  g.addColorStop(1, C.woodDeep);
  rr(c, dx0, deskY, dw, 13 * u, 3 * u);
  c.fillStyle = g;
  c.fill();
  c.fillStyle = 'rgba(255,255,255,0.08)';
  c.fillRect(dx0 + 4 * u, deskY, dw - 8 * u, 1.4 * u);

  // big ops monitor (terminal / log feed)
  const monW = Math.min(dw * 0.62, 150 * u);
  const monH = 88 * u;
  const monX = w * 0.875 - monW / 2;
  const monBottom = deskY - 3 * u;
  drawMonitor(c, monX, monBottom, monW, monH, rnd, u, 'ops');
  // a small "RUN" label on the bezel
  c.fillStyle = 'rgba(240,230,210,0.5)';
  c.font = `700 ${Math.max(7, 7.5 * u)}px ui-sans-serif, system-ui, sans-serif`;
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.fillText('OPS', monX + monW / 2, monBottom - 5 * u);

  // PC tower with subtle LEDs
  const towerX = monX + monW + 10 * u;
  if (towerX + 18 * u < dx1 - 6 * u) {
    rr(c, towerX, deskY - 58 * u, 18 * u, 56 * u, 3 * u);
    c.fillStyle = '#141922';
    c.fill();
    c.strokeStyle = '#0a0d13';
    c.lineWidth = 1.5 * u;
    c.stroke();
    const leds = ['#34d399', '#fbbf24', '#a78bfa', '#34d399'];
    for (let i = 0; i < 4; i++) {
      c.fillStyle = leds[i];
      c.beginPath();
      c.arc(towerX + 9 * u, deskY - 48 * u + i * 10 * u, 1.4 * u, 0, TAU);
      c.fill();
    }
    // vent lines
    c.strokeStyle = 'rgba(255,255,255,0.06)';
    c.lineWidth = 1 * u;
    for (let i = 0; i < 3; i++) {
      c.beginPath();
      c.moveTo(towerX + 3 * u, deskY - 20 * u + i * 3 * u);
      c.lineTo(towerX + 15 * u, deskY - 20 * u + i * 3 * u);
      c.stroke();
    }
  }

  // keyboard
  c.fillStyle = '#1a212c';
  rr(c, dx0 + dw * 0.14, deskY - 4 * u, dw * 0.5, 6 * u, 2 * u);
  c.fill();
  c.fillStyle = 'rgba(255,255,255,0.14)';
  for (let i = 0; i < 7; i++) {
    c.fillRect(dx0 + dw * 0.17 + i * dw * 0.062, deskY - 2.3 * u, 2.4 * u, 1.2 * u);
  }

  sign(c, 'ARCANE ENGINE', dx0 + dw / 2, deskY + 30 * u, u, STATION_META.ops.color);
}