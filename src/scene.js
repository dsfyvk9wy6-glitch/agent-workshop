// Static background art, layout math and small shared drawing helpers.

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

function plaque(c, text, cx, cy, u) {
  c.save();
  c.font = `700 ${Math.max(8, 9.5 * u)}px Palatino, 'Palatino Linotype', Georgia, serif`;
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.fillStyle = 'rgba(236,205,150,0.62)';
  c.fillText(text, cx, cy);
  c.restore();
}

function drawEmblem(c, kind, x, y, r, color) {
  c.save();
  c.fillStyle = 'rgba(8,10,18,0.42)';
  c.beginPath();
  c.arc(x, y, r, 0, TAU);
  c.fill();
  c.strokeStyle = rgba(color, 0.85);
  c.lineWidth = Math.max(1, r * 0.12);
  c.stroke();
  c.fillStyle = '#f6e7c8';
  c.strokeStyle = '#f6e7c8';
  c.lineWidth = Math.max(1.2, r * 0.14);
  c.lineCap = 'round';
  c.lineJoin = 'round';
  const s = r * 0.52;
  if (kind === 'book') {
    c.beginPath();
    c.moveTo(x - s, y - s * 0.65);
    c.quadraticCurveTo(x - s * 0.35, y - s * 0.95, x, y - s * 0.5);
    c.quadraticCurveTo(x + s * 0.35, y - s * 0.95, x + s, y - s * 0.65);
    c.lineTo(x + s, y + s * 0.6);
    c.quadraticCurveTo(x + s * 0.35, y + s * 0.35, x, y + s * 0.75);
    c.quadraticCurveTo(x - s * 0.35, y + s * 0.35, x - s, y + s * 0.6);
    c.closePath();
    c.stroke();
    c.beginPath();
    c.moveTo(x, y - s * 0.5);
    c.lineTo(x, y + s * 0.75);
    c.stroke();
  } else if (kind === 'hammer') {
    c.save();
    c.translate(x, y);
    c.rotate(-0.65);
    c.fillRect(-s * 0.14, -s * 0.35, s * 0.28, s * 1.55);
    c.fillRect(-s * 0.72, -s * 0.95, s * 1.44, s * 0.56);
    c.restore();
  } else if (kind === 'eye') {
    c.beginPath();
    c.moveTo(x - s * 1.15, y);
    c.quadraticCurveTo(x, y - s * 1.15, x + s * 1.15, y);
    c.quadraticCurveTo(x, y + s * 1.15, x - s * 1.15, y);
    c.closePath();
    c.stroke();
    c.fillStyle = rgba(color, 0.95);
    c.beginPath();
    c.arc(x, y, s * 0.38, 0, TAU);
    c.fill();
  } else if (kind === 'envelope') {
    c.strokeRect(x - s, y - s * 0.72, s * 2, s * 1.44);
    c.beginPath();
    c.moveTo(x - s, y - s * 0.72);
    c.lineTo(x, y + s * 0.12);
    c.lineTo(x + s, y - s * 0.72);
    c.stroke();
  } else {
    c.beginPath();
    c.moveTo(x, y - s * 1.15);
    c.bezierCurveTo(x + s * 1.15, y - s * 0.25, x + s * 0.85, y + s * 0.95, x, y + s * 1.05);
    c.bezierCurveTo(x - s * 0.85, y + s * 0.95, x - s * 1.15, y - s * 0.25, x, y - s * 1.15);
    c.closePath();
    c.fillStyle = '#f6e7c8';
    c.fill();
    c.fillStyle = rgba(color, 0.9);
    c.beginPath();
    c.moveTo(x, y - s * 0.15);
    c.quadraticCurveTo(x + s * 0.5, y + s * 0.35, x, y + s * 0.8);
    c.quadraticCurveTo(x - s * 0.5, y + s * 0.35, x, y - s * 0.15);
    c.fill();
  }
  c.restore();
}

function drawBanner(c, cx, top, w, h, color, u, emblem) {
  const half = w / 2;
  const notch = h * 0.2;

  // shadow behind cloth
  c.fillStyle = 'rgba(0,0,0,0.28)';
  c.beginPath();
  c.moveTo(cx - half + 3 * u, top + 4 * u);
  c.lineTo(cx + half + 3 * u, top + 4 * u);
  c.lineTo(cx + half + 3 * u, top + h + 4 * u);
  c.lineTo(cx + 3 * u, top + h - notch + 5 * u);
  c.lineTo(cx - half + 3 * u, top + h + 4 * u);
  c.closePath();
  c.fill();

  const g = c.createLinearGradient(0, top, 0, top + h);
  g.addColorStop(0, rgba(color, 0.85));
  g.addColorStop(0.55, rgba(color, 0.48));
  g.addColorStop(1, rgba(color, 0.26));
  c.fillStyle = g;
  c.beginPath();
  c.moveTo(cx - half, top);
  c.lineTo(cx + half, top);
  c.lineTo(cx + half, top + h);
  c.lineTo(cx, top + h - notch);
  c.lineTo(cx - half, top + h);
  c.closePath();
  c.fill();

  c.strokeStyle = 'rgba(232,190,110,0.55)';
  c.lineWidth = Math.max(1.2, 1.4 * u);
  c.stroke();

  const stripW = Math.max(3, 6 * u);
  c.fillStyle = 'rgba(232,190,110,0.55)';
  c.fillRect(cx - half + stripW * 0.6, top + 3 * u, stripW, h * 0.68);
  c.fillRect(cx + half - stripW * 1.6, top + 3 * u, stripW, h * 0.68);

  // cloth folds
  c.strokeStyle = 'rgba(0,0,0,0.18)';
  c.lineWidth = Math.max(1, 1.1 * u);
  for (const t of [-0.35, 0.25]) {
    c.beginPath();
    c.moveTo(cx + half * t, top + 4 * u);
    c.lineTo(cx + half * t * 0.7, top + h * 0.76);
    c.stroke();
  }

  drawEmblem(c, emblem, cx, top + h * 0.37, Math.min(half * 0.52, h * 0.19), color);

  // rod + finials
  c.strokeStyle = '#e2b45c';
  c.lineWidth = Math.max(2, 2.5 * u);
  c.lineCap = 'round';
  c.beginPath();
  c.moveTo(cx - half - 8 * u, top);
  c.lineTo(cx + half + 8 * u, top);
  c.stroke();
  c.fillStyle = '#f6d78b';
  for (const side of [-1, 1]) {
    c.beginPath();
    c.arc(cx + side * (half + 9 * u), top, 2.6 * u, 0, TAU);
    c.fill();
  }
}

function drawBanners(c, layout) {
  const { w, u, wallY } = layout;
  drawBanner(c, w * 0.216, Math.max(54, wallY - 300 * u), 32 * u, 80 * u, '#10b981', u, 'book');
  drawBanner(c, w * 0.332, Math.max(50, wallY - 332 * u), 44 * u, 86 * u, '#f59e0b', u, 'hammer');
  drawBanner(c, w * 0.681, Math.max(54, wallY - 292 * u), 30 * u, 80 * u, '#ec4899', u, 'eye');
  drawBanner(c, w * 0.751, Math.max(46, wallY - 345 * u), 46 * u, 80 * u, '#3b82f6', u, 'envelope');
  drawBanner(c, w * 0.878, Math.max(50, wallY - 330 * u), 44 * u, 88 * u, '#8b5cf6', u, 'flame');
}

function drawScene(c, layout) {
  const { w, h, u, wallY, floorH } = layout;
  const rnd = mulberry32(20261223);

  let g = c.createLinearGradient(0, 0, 0, wallY);
  g.addColorStop(0, '#0d101c');
  g.addColorStop(0.55, '#171d2e');
  g.addColorStop(1, '#232a3b');
  c.fillStyle = g;
  c.fillRect(0, 0, w, wallY + 2);

  const wainsY = wallY - 92 * u;

  // Stone keep wall: staggered blocks with faint mortar lines.
  const rowH = 50 * u;
  const blockW = 118 * u;
  for (let row = 0, y = 0; y < wainsY; row++, y += rowH) {
    const bottom = Math.min(wainsY, y + rowH);
    c.fillStyle = `rgba(255,255,255,${(row % 2 ? 0.012 : 0.024).toFixed(3)})`;
    c.fillRect(0, y + 1, w, Math.max(0, bottom - y - 2));
    c.strokeStyle = 'rgba(0,0,0,0.20)';
    c.lineWidth = Math.max(1, 1.1 * u);
    c.beginPath();
    c.moveTo(0, bottom);
    c.lineTo(w, bottom);
    c.stroke();
    const offset = (row % 2) * blockW * 0.5;
    c.strokeStyle = 'rgba(0,0,0,0.16)';
    for (let x = offset; x < w; x += blockW) {
      c.beginPath();
      c.moveTo(x, y + 3 * u);
      c.lineTo(x, bottom - 1);
      c.stroke();
    }
    c.strokeStyle = 'rgba(255,255,255,0.035)';
    c.beginPath();
    c.moveTo(0, y + 2);
    c.lineTo(w, y + 2);
    c.stroke();
  }

  c.fillStyle = '#2d1c12';
  c.fillRect(0, wainsY, w, 92 * u);
  c.fillStyle = 'rgba(226,180,92,0.10)';
  c.fillRect(0, wainsY, w, 2 * u);
  const panelW = 62 * u;
  for (let x = 0; x < w; x += panelW) {
    c.strokeStyle = 'rgba(0,0,0,0.30)';
    c.lineWidth = Math.max(1, u);
    c.beginPath();
    c.moveTo(x, wainsY + 6 * u);
    c.lineTo(x, wallY);
    c.stroke();
    c.strokeStyle = 'rgba(255,210,140,0.055)';
    c.beginPath();
    c.moveTo(x + 2 * u, wainsY + 8 * u);
    c.lineTo(x + 2 * u, wallY - 2 * u);
    c.stroke();
  }

  c.fillStyle = '#3a2415';
  c.fillRect(0, wallY - 10 * u, w, 12 * u);
  c.fillStyle = 'rgba(226,180,92,0.16)';
  c.fillRect(0, wallY - 10 * u, w, 1.5 * u);
  c.fillStyle = 'rgba(0,0,0,0.3)';
  c.fillRect(0, wallY + 2 * u, w, 3 * u);

  g = c.createLinearGradient(0, wallY, 0, h);
  g.addColorStop(0, '#3d2818');
  g.addColorStop(0.45, '#2a1b11');
  g.addColorStop(1, '#150d08');
  c.fillStyle = g;
  c.fillRect(0, wallY, w, floorH);

  c.save();
  c.beginPath();
  c.rect(0, wallY, w, floorH);
  c.clip();
  const vp = { x: w * 0.52, y: wallY - 170 * u };
  c.strokeStyle = 'rgba(0,0,0,0.18)';
  c.lineWidth = Math.max(1, 1.2 * u);
  const seams = 26;
  for (let i = 0; i <= seams; i++) {
    const bx = -w * 0.7 + (w * 2.4 * i) / seams;
    c.beginPath();
    c.moveTo(vp.x, vp.y);
    c.lineTo(bx, h + 4);
    c.stroke();
  }
  c.strokeStyle = 'rgba(0,0,0,0.10)';
  for (const f of [0.16, 0.33, 0.52, 0.73]) {
    const y = wallY + floorH * f;
    c.beginPath();
    c.moveTo(0, y);
    c.lineTo(w, y);
    c.stroke();
  }
  g = c.createRadialGradient(
    w * 0.54, wallY + floorH * 0.5, 10,
    w * 0.54, wallY + floorH * 0.5, Math.max(w, h) * 0.4,
  );
  g.addColorStop(0, 'rgba(251,146,60,0.10)');
  g.addColorStop(1, 'rgba(251,146,60,0)');
  c.fillStyle = g;
  c.fillRect(0, wallY, w, floorH);
  c.restore();

  drawBanners(c, layout);
  drawStringLights(c, layout);
  drawBookshelf(c, layout, rnd);
  drawWindow(c, layout, rnd);
  drawMailroom(c, layout, rnd);
  drawPlant(c, layout);
  drawRug(c, layout);
  drawCodeDesk(c, layout, rnd);
  drawOpsDesk(c, layout, rnd);

  const vg = c.createRadialGradient(
    w * 0.52, h * 0.55, Math.min(w, h) * 0.25,
    w * 0.52, h * 0.55, Math.max(w, h) * 0.78,
  );
  vg.addColorStop(0, 'rgba(0,0,0,0)');
  vg.addColorStop(1, 'rgba(0,0,0,0.46)');
  c.fillStyle = vg;
  c.fillRect(0, 0, w, h);
}

function drawStringLights(c, layout) {
  const { w, u } = layout;
  const spans = 5;
  const topY = 22;
  const sag = 34;
  c.lineCap = 'round';
  for (let i = 0; i < spans; i++) {
    const x0 = (w / spans) * i;
    const x1 = (w / spans) * (i + 1);
    const midX = (x0 + x1) / 2;
    c.strokeStyle = 'rgba(15,23,42,0.9)';
    c.lineWidth = 1.5;
    c.beginPath();
    c.moveTo(x0, topY);
    c.quadraticCurveTo(midX, topY + sag * 2, x1, topY);
    c.stroke();
    for (const t of [0.18, 0.36, 0.54, 0.72, 0.88]) {
      const bx = (1 - t) * (1 - t) * x0 + 2 * (1 - t) * t * midX + t * t * x1;
      const by = (1 - t) * (1 - t) * topY + 2 * (1 - t) * t * (topY + sag * 2) + t * t * topY + 4;
      const gg = c.createRadialGradient(bx, by, 0, bx, by, 22 * u);
      gg.addColorStop(0, 'rgba(255,200,110,0.5)');
      gg.addColorStop(0.5, 'rgba(255,190,90,0.12)');
      gg.addColorStop(1, 'rgba(255,190,90,0)');
      c.fillStyle = gg;
      c.beginPath();
      c.arc(bx, by, 22 * u, 0, TAU);
      c.fill();
      c.fillStyle = '#ffe6ad';
      c.beginPath();
      c.arc(bx, by, 3.2 * u, 0, TAU);
      c.fill();
      c.fillStyle = 'rgba(255,255,255,0.7)';
      c.beginPath();
      c.arc(bx - 1 * u, by - 1 * u, 1 * u, 0, TAU);
      c.fill();
    }
  }
}

function drawBookshelf(c, layout, rnd) {
  const { w, u, wallY } = layout;
  const bw = Math.max(120, w * 0.155);
  const bx = w * 0.035;
  const bTop = wallY - 310 * u;
  const bBot = wallY + 2 * u;
  const shelfCount = 4;

  const halo = c.createRadialGradient(bx + bw / 2, bTop - 10 * u, 0, bx + bw / 2, bTop - 10 * u, bw * 0.9);
  halo.addColorStop(0, 'rgba(251,191,36,0.10)');
  halo.addColorStop(1, 'rgba(251,191,36,0)');
  c.fillStyle = halo;
  c.fillRect(bx - 80 * u, bTop - 100 * u, bw + 160 * u, 140 * u);

  rr(c, bx, bTop, bw, bBot - bTop, 6 * u);
  c.fillStyle = '#3d2717';
  c.fill();
  c.strokeStyle = '#1c1008';
  c.lineWidth = 2 * u;
  c.stroke();

  const pad = 8 * u;
  const innerX = bx + pad;
  const innerW = bw - pad * 2;
  const innerTop = bTop + pad;
  const innerBottom = bBot - pad * 1.5;
  const cellH = (innerBottom - innerTop) / shelfCount;

  for (let s = 0; s < shelfCount; s++) {
    const sy = innerTop + s * cellH;
    c.fillStyle = '#130b06';
    c.fillRect(innerX, sy, innerW, cellH - 4 * u);
    let x = innerX + 3 * u;
    while (x < innerX + innerW - 12 * u) {
      const bookW = (7 + rnd() * 9) * u;
      if (x + bookW > innerX + innerW - 3 * u) break;
      const bh = (cellH - 6 * u) * (0.55 + rnd() * 0.36);
      const by = sy + cellH - 4 * u - bh;
      c.fillStyle = BOOK_COLORS[Math.floor(rnd() * BOOK_COLORS.length)];
      c.fillRect(x, by, bookW, bh);
      c.fillStyle = 'rgba(255,255,255,0.14)';
      c.fillRect(x + u, by + 2 * u, Math.max(1, u), bh - 4 * u);
      if (rnd() < 0.45) {
        c.fillStyle = 'rgba(0,0,0,0.26)';
        c.fillRect(x, by + bh * 0.28, bookW, 2 * u);
      }
      x += bookW + (1 + rnd() * 2) * u;
    }
    c.fillStyle = '#4a2f1b';
    c.fillRect(innerX - 2 * u, sy + cellH - 4 * u, innerW + 4 * u, 4 * u);
    c.fillStyle = 'rgba(255,255,255,0.06)';
    c.fillRect(innerX - 2 * u, sy + cellH - 4 * u, innerW + 4 * u, 1 * u);
  }

  plaque(c, "SAGE'S LIBRARY", bx + bw / 2, bTop - 11 * u, u);

  const px = bx + bw * 0.8;
  c.fillStyle = '#b45309';
  c.beginPath();
  c.moveTo(px - 7 * u, bTop - 2 * u);
  c.lineTo(px + 7 * u, bTop - 2 * u);
  c.lineTo(px + 5 * u, bTop - 14 * u);
  c.lineTo(px - 5 * u, bTop - 14 * u);
  c.closePath();
  c.fill();
  c.fillStyle = '#15803d';
  for (const [dx, ang] of [[-3, -0.5], [2, 0.2], [0, -0.1]]) {
    c.save();
    c.translate(px + dx * u, bTop - 14 * u);
    c.rotate(ang);
    c.beginPath();
    c.ellipse(0, -8 * u, 3.5 * u, 9 * u, 0, 0, TAU);
    c.fill();
    c.restore();
  }
}

function archPath(c, cx, springY, bottomY, r) {
  c.beginPath();
  c.moveTo(cx - r, bottomY);
  c.lineTo(cx - r, springY);
  c.arc(cx, springY, r, Math.PI, Math.PI * 2, false);
  c.lineTo(cx + r, bottomY);
  c.closePath();
}

function drawWindow(c, layout, rnd) {
  const { w, u, wallY } = layout;
  const cx = w * 0.55;
  const ww = Math.min(w * 0.19, 280 * u);
  const archR = ww / 2;
  const bottomY = wallY - 62 * u;
  const springY = wallY - 320 * u + archR;

  const glow = c.createRadialGradient(cx, bottomY - 90 * u, 10, cx, bottomY - 90 * u, ww * 1.1);
  glow.addColorStop(0, 'rgba(125,165,255,0.10)');
  glow.addColorStop(1, 'rgba(125,165,255,0)');
  c.fillStyle = glow;
  c.fillRect(cx - ww * 1.4, wallY - 360 * u, ww * 2.8, 320 * u);

  archPath(c, cx, springY, bottomY, archR);
  c.fillStyle = '#40271a';
  c.fill();
  c.strokeStyle = '#1f120a';
  c.lineWidth = 2.5 * u;
  c.stroke();

  const inset = 9 * u;
  const rIn = archR - inset;
  const skyTop = springY - rIn;
  archPath(c, cx, springY, bottomY - inset * 0.5, rIn);
  c.save();
  c.clip();
  let g = c.createLinearGradient(0, skyTop, 0, bottomY);
  g.addColorStop(0, '#07132a');
  g.addColorStop(0.55, '#102b4e');
  g.addColorStop(1, '#1e3a5f');
  c.fillStyle = g;
  c.fillRect(cx - archR, skyTop, archR * 2, bottomY - skyTop + 2);

  for (let i = 0; i < 34; i++) {
    const sx = cx - archR + rnd() * archR * 2;
    const sy = skyTop + rnd() * (bottomY - skyTop) * 0.8;
    c.fillStyle = `rgba(224,242,254,${(0.25 + rnd() * 0.65).toFixed(2)})`;
    c.beginPath();
    c.arc(sx, sy, (0.6 + rnd() * 1.1) * Math.max(0.7, u * 1.1), 0, TAU);
    c.fill();
  }

  const mx = cx + archR * 0.34;
  const my = springY - archR * 0.28;
  const mr = 24 * u;
  g = c.createRadialGradient(mx, my, mr * 0.4, mx, my, mr * 3.6);
  g.addColorStop(0, 'rgba(253,230,138,0.28)');
  g.addColorStop(1, 'rgba(253,230,138,0)');
  c.fillStyle = g;
  c.beginPath();
  c.arc(mx, my, mr * 3.6, 0, TAU);
  c.fill();
  c.fillStyle = '#fde68a';
  c.beginPath();
  c.arc(mx, my, mr, 0, TAU);
  c.fill();
  c.fillStyle = 'rgba(180,140,60,0.15)';
  for (const [dx, dy, cr] of [[-0.3, -0.2, 0.22], [0.25, 0.3, 0.16], [-0.1, 0.4, 0.12]]) {
    c.beginPath();
    c.arc(mx + dx * mr, my + dy * mr, cr * mr, 0, TAU);
    c.fill();
  }

  c.fillStyle = '#0a182b';
  c.beginPath();
  c.moveTo(cx - archR, bottomY);
  c.lineTo(cx - archR, bottomY - 26 * u);
  c.quadraticCurveTo(cx - archR * 0.6, bottomY - 50 * u, cx - archR * 0.1, bottomY - 28 * u);
  c.quadraticCurveTo(cx + archR * 0.4, bottomY - 12 * u, cx + archR * 0.7, bottomY - 34 * u);
  c.quadraticCurveTo(cx + archR * 0.9, bottomY - 44 * u, cx + archR, bottomY - 30 * u);
  c.lineTo(cx + archR, bottomY);
  c.closePath();
  c.fill();
  c.restore();

  c.strokeStyle = '#3a2417';
  c.lineWidth = 5 * u;
  c.lineCap = 'butt';
  c.beginPath();
  c.moveTo(cx, skyTop + 2 * u);
  c.lineTo(cx, bottomY - 1 * u);
  c.stroke();
  c.beginPath();
  c.moveTo(cx - archR + 2 * u, springY);
  c.lineTo(cx + archR - 2 * u, springY);
  c.stroke();
  c.strokeStyle = 'rgba(255,255,255,0.07)';
  c.lineWidth = 1 * u;
  c.beginPath();
  c.moveTo(cx - 2.5 * u, skyTop + 4 * u);
  c.lineTo(cx - 2.5 * u, bottomY - 3 * u);
  c.stroke();

  rr(c, cx - archR - 14 * u, bottomY, ww + 28 * u, 11 * u, 3 * u);
  c.fillStyle = '#5b3a22';
  c.fill();
  c.fillStyle = 'rgba(255,255,255,0.10)';
  c.fillRect(cx - archR - 12 * u, bottomY, ww + 24 * u, 1.5 * u);

  drawCurtain(c, -1, cx, springY, bottomY, archR, u);
  drawCurtain(c, 1, cx, springY, bottomY, archR, u);
  plaque(c, 'SCRYING SPIRE', cx, bottomY + 23 * u, u);
}

function drawCurtain(c, side, cx, springY, bottomY, archR, u) {
  const topY = springY - archR - 8 * u;
  const outer = cx + side * (archR + 30 * u);
  const inner = cx + side * (archR - 3 * u);
  c.save();
  c.beginPath();
  c.moveTo(outer, topY);
  c.lineTo(inner, topY);
  c.quadraticCurveTo(cx + side * (archR + 14 * u), springY + 10 * u, inner - side * 2 * u, bottomY + 30 * u);
  c.quadraticCurveTo(outer + side * 10 * u, bottomY + 14 * u, outer, springY + 40 * u);
  c.closePath();
  const g = c.createLinearGradient(outer, topY, inner, bottomY);
  g.addColorStop(0, '#3d0c0c');
  g.addColorStop(0.5, '#7f1d1d');
  g.addColorStop(1, '#4c1010');
  c.fillStyle = g;
  c.fill();
  c.clip();
  c.strokeStyle = 'rgba(0,0,0,0.3)';
  c.lineWidth = 1.6 * u;
  for (const t of [0.25, 0.5, 0.75]) {
    const x = outer + (inner - outer) * t;
    c.beginPath();
    c.moveTo(x, topY);
    c.quadraticCurveTo(x + side * 5 * u, springY, x - side * 2 * u, bottomY + 30 * u);
    c.stroke();
  }
  c.restore();
  c.strokeStyle = 'rgba(251,191,36,0.65)';
  c.lineWidth = 2.5 * u;
  c.beginPath();
  c.moveTo(outer + side * 3 * u, springY + 44 * u);
  c.quadraticCurveTo((outer + inner) / 2, springY + 52 * u, inner - side * 3 * u, springY + 44 * u);
  c.stroke();
}

function drawMailroom(c, layout, rnd) {
  const { w, u, wallY } = layout;
  const x0 = w * 0.695;
  const x1 = w * 0.805;
  const mw = x1 - x0;
  const mTop = wallY - 250 * u;
  const mH = 210 * u;

  const glow = c.createRadialGradient(x0 + mw / 2, mTop + mH / 2, 0, x0 + mw / 2, mTop + mH / 2, mw * 0.9);
  glow.addColorStop(0, 'rgba(59,130,246,0.10)');
  glow.addColorStop(1, 'rgba(59,130,246,0)');
  c.fillStyle = glow;
  c.fillRect(x0 - 60 * u, mTop - 80 * u, mw + 120 * u, mH + 140 * u);

  rr(c, x0, mTop, mw, mH, 5 * u);
  c.fillStyle = '#432a18';
  c.fill();
  c.strokeStyle = '#1c1008';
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
      c.fillStyle = '#0f0906';
      c.fill();
      c.fillStyle = 'rgba(0,0,0,0.35)';
      c.fillRect(bx, by, cw, 4 * u);
      if (rnd() < 0.62) {
        const ew = cw * 0.72;
        const eh = ch * 0.52;
        const ex = bx + (cw - ew) / 2;
        const ey = by + ch - eh - 3 * u;
        c.save();
        c.translate(ex + ew / 2, ey + eh / 2);
        c.rotate((rnd() - 0.5) * 0.26);
        rr(c, -ew / 2, -eh / 2, ew, eh, 1.5 * u);
        c.fillStyle = '#eadbbd';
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
          c.arc(0, 2.5 * u, 2.4 * u, 0, TAU);
          c.fill();
        }
        c.restore();
      }
    }
  }
  plaque(c, 'OWL POST', x0 + mw / 2, wallY + 18 * u, u);
}

function drawPlant(c, layout) {
  const { w, u, wallY, floorH } = layout;
  const px = w * 0.668;
  const baseY = wallY + floorH * 0.17;
  const g = c.createRadialGradient(px, baseY, 0, px, baseY, 70 * u);
  g.addColorStop(0, 'rgba(0,0,0,0.35)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  c.fillStyle = g;
  c.beginPath();
  c.ellipse(px, baseY, 34 * u, 9 * u, 0, 0, TAU);
  c.fill();

  for (const [ang, len, col] of [
    [-0.85, 46, '#166534'], [-0.35, 58, '#15803d'], [0.15, 52, '#16a34a'],
    [0.62, 40, '#14532d'], [-0.1, 40, '#22c55e'],
  ]) {
    c.save();
    c.translate(px, baseY - 28 * u);
    c.rotate(ang);
    c.fillStyle = col;
    c.beginPath();
    c.ellipse(0, -len * u * 0.5, 9 * u, len * u * 0.5, 0, 0, TAU);
    c.fill();
    c.strokeStyle = 'rgba(0,0,0,0.2)';
    c.lineWidth = 1 * u;
    c.beginPath();
    c.moveTo(0, 0);
    c.lineTo(0, -len * u * 0.85);
    c.stroke();
    c.restore();
  }

  const g2 = c.createLinearGradient(px - 18 * u, 0, px + 18 * u, 0);
  g2.addColorStop(0, '#7c2d12');
  g2.addColorStop(0.45, '#c2410c');
  g2.addColorStop(1, '#7c2d12');
  c.fillStyle = g2;
  c.beginPath();
  c.moveTo(px - 15 * u, baseY - 28 * u);
  c.lineTo(px + 15 * u, baseY - 28 * u);
  c.lineTo(px + 11 * u, baseY);
  c.lineTo(px - 11 * u, baseY);
  c.closePath();
  c.fill();
  rr(c, px - 17 * u, baseY - 32 * u, 34 * u, 6 * u, 2 * u);
  c.fillStyle = '#9a3412';
  c.fill();
  c.fillStyle = 'rgba(255,255,255,0.10)';
  c.fillRect(px - 13 * u, baseY - 25 * u, 3 * u, 21 * u);
}

function drawRug(c, layout) {
  const { w, u, wallY, floorH } = layout;
  const cx = w * 0.54;
  const cy = wallY + floorH * 0.62;
  const rx = Math.min(w * 0.275, 470 * u);
  const ry = floorH * 0.27;

  c.fillStyle = 'rgba(0,0,0,0.25)';
  c.beginPath();
  c.ellipse(cx, cy + 5 * u, rx + 6 * u, ry + 4 * u, 0, 0, TAU);
  c.fill();

  const g = c.createRadialGradient(cx, cy, 10, cx, cy, rx);
  g.addColorStop(0, '#6a2525');
  g.addColorStop(0.65, '#4f1a1a');
  g.addColorStop(1, '#381111');
  c.fillStyle = g;
  c.beginPath();
  c.ellipse(cx, cy, rx, ry, 0, 0, TAU);
  c.fill();

  c.strokeStyle = 'rgba(251,191,36,0.62)';
  c.lineWidth = 7 * u;
  c.beginPath();
  c.ellipse(cx, cy, rx - 4 * u, ry - 3 * u, 0, 0, TAU);
  c.stroke();
  c.strokeStyle = 'rgba(251,191,36,0.32)';
  c.lineWidth = 2 * u;
  c.beginPath();
  c.ellipse(cx, cy, rx * 0.9, ry * 0.86, 0, 0, TAU);
  c.stroke();
  c.strokeStyle = 'rgba(251,191,36,0.20)';
  c.lineWidth = 1.6 * u;
  c.beginPath();
  c.ellipse(cx, cy, rx * 0.76, ry * 0.66, 0, 0, TAU);
  c.stroke();

  c.save();
  c.beginPath();
  c.ellipse(cx, cy, rx * 0.86, ry * 0.82, 0, 0, TAU);
  c.clip();
  c.strokeStyle = 'rgba(255,220,150,0.12)';
  c.lineWidth = 1.5 * u;
  const step = 26 * u;
  for (let d = -rx - ry; d <= rx + ry; d += step) {
    c.beginPath();
    c.moveTo(cx + d, cy - ry);
    c.lineTo(cx + d + ry * 1.4, cy + ry);
    c.stroke();
    c.beginPath();
    c.moveTo(cx + d, cy - ry);
    c.lineTo(cx + d - ry * 1.4, cy + ry);
    c.stroke();
  }
  c.restore();

  c.strokeStyle = 'rgba(245,236,217,0.4)';
  c.lineWidth = 1.4 * u;
  for (let i = -4; i <= 4; i++) {
    const y = cy + i * ry * 0.16;
    const dxf = Math.sqrt(Math.max(0, 1 - (i * 0.16) ** 2)) * rx;
    c.beginPath();
    c.moveTo(cx - dxf, y);
    c.lineTo(cx - dxf - 7 * u, y + 1.5 * i * u);
    c.stroke();
    c.beginPath();
    c.moveTo(cx + dxf, y);
    c.lineTo(cx + dxf + 7 * u, y + 1.5 * i * u);
    c.stroke();
  }
}

function drawMonitor(c, x, bottom, mw, mh, rnd, u) {
  c.fillStyle = '#0c1220';
  rr(c, x, bottom - mh, mw, mh, 4 * u);
  c.fill();
  c.strokeStyle = 'rgba(255,255,255,0.10)';
  c.lineWidth = 1 * u;
  c.stroke();

  const sx = x + 4 * u;
  const sy = bottom - mh + 4 * u;
  const sw = mw - 8 * u;
  const sh = mh - 12 * u;
  const g = c.createLinearGradient(0, sy, 0, sy + sh);
  g.addColorStop(0, '#07182b');
  g.addColorStop(1, '#0c2540');
  rr(c, sx, sy, sw, sh, 2 * u);
  c.fillStyle = g;
  c.fill();

  c.save();
  rr(c, sx, sy, sw, sh, 2 * u);
  c.clip();
  const colors = ['#f59e0b', '#34d399', '#60a5fa', '#f472b6', '#a78bfa', '#e2e8f0'];
  const lineH = Math.max(2.4, 4.8 * u);
  for (let ly = sy + 4 * u; ly < sy + sh - 2 * u; ly += lineH + 2.2 * u) {
    let lx = sx + 3 * u + Math.floor(rnd() * 3) * 6 * u;
    const segs = 2 + Math.floor(rnd() * 3);
    for (let s = 0; s < segs && lx < sx + sw - 4 * u; s++) {
      const segW = Math.min(sx + sw - 3 * u - lx, (7 + rnd() * 22) * u);
      c.globalAlpha = 0.72;
      c.fillStyle = colors[Math.floor(rnd() * colors.length)];
      c.fillRect(lx, ly, segW, Math.max(1.4, 2.1 * u));
      lx += segW + 4 * u;
    }
  }
  c.globalAlpha = 1;
  c.restore();

  c.fillStyle = '#1f2937';
  c.fillRect(x + mw / 2 - 3 * u, bottom, 6 * u, 5 * u);
  c.fillStyle = '#111827';
  rr(c, x + mw / 2 - 11 * u, bottom + 4 * u, 22 * u, 3 * u, 1.5 * u);
  c.fill();
}

function drawCodeDesk(c, layout, rnd) {
  const { w, u, wallY } = layout;
  const dx = w * 0.243;
  const dw = w * 0.175;
  const deskY = wallY - 96 * u;
  const legBottom = wallY + 2 * u;
  const lampX = dx + dw * 0.9;

  let g = c.createRadialGradient(
    lampX - 8 * u, deskY - 42 * u, 0,
    lampX - 8 * u, deskY - 42 * u, 150 * u,
  );
  g.addColorStop(0, 'rgba(255,190,90,0.24)');
  g.addColorStop(1, 'rgba(255,190,90,0)');
  c.fillStyle = g;
  c.fillRect(lampX - 180 * u, deskY - 200 * u, 360 * u, 260 * u);

  c.fillStyle = '#2e1c11';
  c.fillRect(dx + 6 * u, deskY + 10 * u, 6 * u, legBottom - deskY - 8 * u);
  c.fillRect(dx + dw - 12 * u, deskY + 10 * u, 6 * u, legBottom - deskY - 8 * u);

  g = c.createLinearGradient(0, deskY, 0, deskY + 12 * u);
  g.addColorStop(0, '#5a3a22');
  g.addColorStop(1, '#35210f');
  rr(c, dx, deskY, dw, 11 * u, 3 * u);
  c.fillStyle = g;
  c.fill();
  c.fillStyle = 'rgba(255,255,255,0.08)';
  c.fillRect(dx + 3 * u, deskY, dw - 6 * u, 1.2 * u);

  const mw = dw * 0.42;
  const mh = 64 * u;
  const bottom = deskY - 2 * u;
  drawMonitor(c, dx + dw * 0.07, bottom, mw, mh, rnd, u);
  drawMonitor(c, dx + dw * 0.51, bottom, mw, mh, rnd, u);

  c.fillStyle = '#111827';
  rr(c, dx + dw * 0.22, deskY - 3 * u, dw * 0.4, 5 * u, 1.5 * u);
  c.fill();
  c.fillStyle = 'rgba(255,255,255,0.18)';
  for (let i = 0; i < 6; i++) {
    c.fillRect(dx + dw * 0.24 + i * dw * 0.058, deskY - 1.6 * u, 2 * u, 1 * u);
  }

  const mx = dx + dw * 0.68;
  c.fillStyle = '#ec4899';
  rr(c, mx, deskY - 12 * u, 10 * u, 12 * u, 2 * u);
  c.fill();
  c.strokeStyle = '#ec4899';
  c.lineWidth = 2 * u;
  c.beginPath();
  c.arc(mx + 11 * u, deskY - 6 * u, 3.5 * u, -1.2, 1.2);
  c.stroke();
  c.fillStyle = 'rgba(255,255,255,0.18)';
  c.fillRect(mx + 1.5 * u, deskY - 10 * u, 1.5 * u, 8 * u);

  c.strokeStyle = '#475569';
  c.lineWidth = 2.5 * u;
  c.lineCap = 'round';
  c.beginPath();
  c.moveTo(lampX, deskY - 2 * u);
  c.lineTo(lampX, deskY - 42 * u);
  c.lineTo(lampX - 14 * u, deskY - 56 * u);
  c.stroke();
  const shade = c.createLinearGradient(lampX, deskY - 60 * u, lampX, deskY - 44 * u);
  shade.addColorStop(0, '#fde68a');
  shade.addColorStop(1, '#d97706');
  c.save();
  c.translate(lampX - 16 * u, deskY - 56 * u);
  c.rotate(-0.5);
  c.fillStyle = shade;
  c.beginPath();
  c.moveTo(-5 * u, -9 * u);
  c.lineTo(24 * u, -5 * u);
  c.lineTo(24 * u, 5 * u);
  c.lineTo(-5 * u, 9 * u);
  c.closePath();
  c.fill();
  c.restore();

  plaque(c, 'RUNESMITH FORGE', dx + dw / 2, deskY + 30 * u, u);
}

function drawOpsDesk(c, layout, rnd) {
  const { w, u, floorH, opsDeskY: deskY } = layout;
  const dx0 = w * 0.82;
  const dx1 = w * 0.992;
  const dw = dx1 - dx0;

  let g = c.createRadialGradient(w * 0.885, deskY - 58 * u, 0, w * 0.885, deskY - 58 * u, 150 * u);
  g.addColorStop(0, 'rgba(52,211,153,0.16)');
  g.addColorStop(1, 'rgba(52,211,153,0)');
  c.fillStyle = g;
  c.fillRect(w * 0.74, deskY - 190 * u, w * 0.26, 230 * u);

  const legH = Math.min(floorH * 0.17, 84 * u);
  c.fillStyle = '#24160d';
  c.fillRect(dx0 + 6 * u, deskY + 11 * u, 7 * u, legH);
  c.fillRect(dx1 - 14 * u, deskY + 11 * u, 7 * u, legH);

  g = c.createLinearGradient(0, deskY, 0, deskY + 13 * u);
  g.addColorStop(0, '#523421');
  g.addColorStop(1, '#2b1a0e');
  rr(c, dx0, deskY, dw, 13 * u, 3 * u);
  c.fillStyle = g;
  c.fill();
  c.fillStyle = 'rgba(255,255,255,0.08)';
  c.fillRect(dx0 + 4 * u, deskY, dw - 8 * u, 1.4 * u);

  const crtW = Math.min(dw * 0.6, 140 * u);
  const crtH = 92 * u;
  const crtX = w * 0.872 - crtW / 2;
  const crtBottom = deskY - 3 * u;
  const crtTop = crtBottom - crtH;
  rr(c, crtX - 5 * u, crtTop - 5 * u, crtW + 10 * u, crtH + 9 * u, 9 * u);
  c.fillStyle = '#1b1b2c';
  c.fill();
  c.strokeStyle = '#0a0a14';
  c.lineWidth = 2 * u;
  c.stroke();

  const sx = crtX;
  const sy = crtTop + 7 * u;
  const sw = crtW;
  const sh = crtH - 27 * u;
  rr(c, sx, sy, sw, sh, 5 * u);
  g = c.createLinearGradient(0, sy, 0, sy + sh);
  g.addColorStop(0, '#04261f');
  g.addColorStop(1, '#0a3d31');
  c.fillStyle = g;
  c.fill();
  c.save();
  rr(c, sx, sy, sw, sh, 5 * u);
  c.clip();
  const colors = ['#34d399', '#6ee7b7', '#a78bfa', '#fbbf24', '#60a5fa'];
  const lh = Math.max(2.6, 5.2 * u);
  for (let ly = sy + 4 * u; ly < sy + sh - 2 * u; ly += lh + 2.2 * u) {
    let lx = sx + 4 * u;
    if (rnd() < 0.22) continue;
    const segs = 1 + Math.floor(rnd() * 3);
    for (let s = 0; s < segs && lx < sx + sw - 4 * u; s++) {
      const segW = Math.min(sx + sw - 3 * u - lx, (6 + rnd() * 24) * u);
      c.globalAlpha = 0.8;
      c.fillStyle = colors[Math.floor(rnd() * colors.length)];
      c.fillRect(lx, ly, segW, Math.max(1.4, 2.2 * u));
      lx += segW + 3 * u;
    }
  }
  c.globalAlpha = 1;
  c.restore();

  c.fillStyle = 'rgba(245,236,217,0.55)';
  c.font = `700 ${Math.max(8, 8.5 * u)}px ui-sans-serif, system-ui, sans-serif`;
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.fillText('RUNE', crtX + crtW / 2, crtTop + crtH - 8 * u);

  const towerX = crtX + crtW + 8 * u;
  if (towerX + 16 * u < dx1 - 6 * u) {
    rr(c, towerX, deskY - 56 * u, 16 * u, 54 * u, 3 * u);
    c.fillStyle = '#131322';
    c.fill();
    c.strokeStyle = '#090912';
    c.lineWidth = 1.5 * u;
    c.stroke();
    const leds = ['#34d399', '#fbbf24', '#a78bfa', '#34d399'];
    for (let i = 0; i < 4; i++) {
      c.fillStyle = leds[i];
      c.beginPath();
      c.arc(towerX + 8 * u, deskY - 46 * u + i * 10 * u, 1.4 * u, 0, TAU);
      c.fill();
    }
  }

  c.fillStyle = '#111827';
  rr(c, dx0 + dw * 0.16, deskY - 4 * u, dw * 0.52, 6 * u, 2 * u);
  c.fill();
  c.fillStyle = 'rgba(255,255,255,0.16)';
  for (let i = 0; i < 7; i++) {
    c.fillRect(dx0 + dw * 0.19 + i * dw * 0.066, deskY - 2.3 * u, 2.4 * u, 1.2 * u);
  }

  plaque(c, 'ARCANE ENGINE', dx0 + dw / 2, deskY + 30 * u, u);
}
