// Workshop Cat — mascot that naps on the rug, then gets zoomies when work fires.

import { TAU, clamp } from './scene.js';

export class WorkshopCat {
  constructor() {
    this.x = null;
    this.y = null;
    this.dir = 1;
    this.hop = 0;
    this.zoomUntil = 0;
    this.targetX = null;
    this.moving = false;
    this.zoomingNow = false;
  }

  scale(sx, sy) {
    if (this.x == null) return;
    this.x *= sx;
    this.y *= sy;
    this.targetX = null;
  }

  onEvent(ts, layout) {
    if (this.x == null) {
      this.x = layout.catHome.x;
      this.y = layout.catHome.y;
    }
    if (ts > this.zoomUntil) {
      this.targetX = this.x < layout.w * 0.5 ? layout.w * 0.74 : layout.w * 0.24;
    }
    this.zoomUntil = ts + 5000;
  }

  update(dt, ts, layout) {
    const home = layout.catHome;
    if (this.x == null) {
      this.x = home.x;
      this.y = home.y;
    }

    if (ts < this.zoomUntil) {
      this.zoomingNow = true;
      if (this.targetX == null) {
        this.targetX = this.x < layout.w * 0.5 ? layout.w * 0.74 : layout.w * 0.24;
      }
      const dx = this.targetX - this.x;
      if (Math.abs(dx) < 8) {
        this.targetX = this.targetX > layout.w * 0.5 ? layout.w * 0.24 : layout.w * 0.74;
      }
      const dir = dx >= 0 ? 1 : -1;
      this.dir = dir;
      this.x = clamp(this.x + dir * 310 * layout.u * dt, layout.w * 0.15, layout.w * 0.8);
      this.y += (home.y - this.y) * Math.min(1, dt * 8);
      this.hop = Math.abs(Math.sin(ts / 65)) * 9 * layout.u;
      this.moving = true;
      return;
    }

    this.zoomingNow = false;
    if (this.targetX != null) this.targetX = null;
    const dx = home.x - this.x;
    const dy = home.y - this.y;
    const dist = Math.hypot(dx, dy);
    if (dist > 1.5) {
      const step = Math.min(120 * layout.u * dt, dist);
      this.x += (dx / dist) * step;
      this.y += (dy / dist) * step;
      this.dir = dx < 0 ? -1 : 1;
      this.hop = Math.abs(Math.sin(ts / 95)) * 3 * layout.u;
      this.moving = true;
    } else {
      this.x = home.x;
      this.y = home.y;
      this.dir = 1;
      this.hop = 0;
      this.moving = false;
    }
  }

  draw(c, ts, layout) {
    if (this.x == null) return;
    const s = layout.cs * 0.92;
    const zoom = this.zoomingNow;
    const x = this.x;
    const groundY = this.y;

    c.fillStyle = 'rgba(0,0,0,0.28)';
    c.beginPath();
    c.ellipse(x, groundY + 2 * s, 27 * s, 6 * s, 0, 0, TAU);
    c.fill();

    c.save();
    c.translate(x, groundY - this.hop);
    c.scale(this.dir, 1);

    if (zoom) {
      c.strokeStyle = 'rgba(253,224,71,0.35)';
      c.lineWidth = 2 * s;
      c.lineCap = 'round';
      for (let i = 0; i < 3; i++) {
        const yy = -8 * s - i * 7 * s;
        const off = ((ts / 50 + i * 11) % 22) * s;
        c.beginPath();
        c.moveTo(-36 * s - off, yy);
        c.lineTo(-24 * s - off, yy);
        c.stroke();
      }
    }

    // tail
    const wag = zoom ? Math.sin(ts / 55) * 0.8 : Math.sin(ts / 900) * 0.2;
    const tailTipX = -30 * s;
    const tailTipY = -32 * s + (zoom ? Math.sin(ts / 70) * 5 * s : 0);
    c.strokeStyle = '#d97706';
    c.lineWidth = 5.5 * s;
    c.lineCap = 'round';
    c.beginPath();
    c.moveTo(-18 * s, -8 * s);
    c.quadraticCurveTo(-36 * s, -16 * s - wag * 10 * s, tailTipX, tailTipY);
    c.stroke();
    c.strokeStyle = '#fbbf24';
    c.lineWidth = 2.4 * s;
    c.beginPath();
    c.moveTo(-18 * s, -8 * s);
    c.quadraticCurveTo(-36 * s, -16 * s - wag * 10 * s, tailTipX, tailTipY);
    c.stroke();

    // body
    const bodyGrad = c.createLinearGradient(0, -26 * s, 0, -2 * s);
    bodyGrad.addColorStop(0, '#f59e0b');
    bodyGrad.addColorStop(1, '#b45309');
    c.fillStyle = bodyGrad;
    c.beginPath();
    c.ellipse(-2 * s, -12 * s, 22 * s, 12 * s, 0, 0, TAU);
    c.fill();
    c.strokeStyle = 'rgba(80,35,5,0.55)';
    c.lineWidth = 1.4 * s;
    c.stroke();

    // stripes
    c.strokeStyle = 'rgba(120,53,15,0.55)';
    c.lineWidth = 2.4 * s;
    for (const [sx, sy] of [[-8, -22], [-1, -23], [6, -22]]) {
      c.beginPath();
      c.moveTo(sx * s, sy * s);
      c.lineTo((sx + 2) * s, (sy + 6) * s);
      c.stroke();
    }

    // front paws
    c.fillStyle = '#fde68a';
    for (const px of [15, 22.5]) {
      c.beginPath();
      c.ellipse(px * s, -2.5 * s, 4.6 * s, 3 * s, 0, 0, TAU);
      c.fill();
    }

    // head
    const hy = -22 * s;
    c.fillStyle = '#f59e0b';
    c.beginPath();
    c.arc(17 * s, hy, 11.5 * s, 0, TAU);
    c.fill();
    c.strokeStyle = 'rgba(80,35,5,0.5)';
    c.lineWidth = 1.3 * s;
    c.stroke();

    for (const ex of [11, 23]) {
      c.beginPath();
      c.moveTo((ex - 4.5) * s, hy - 8 * s);
      c.lineTo((ex + 1) * s, hy - 17 * s);
      c.lineTo((ex + 5) * s, hy - 8 * s);
      c.closePath();
      c.fillStyle = '#f59e0b';
      c.fill();
      c.strokeStyle = 'rgba(80,35,5,0.5)';
      c.lineWidth = 1.2 * s;
      c.stroke();
    }
    c.fillStyle = '#fda4af';
    for (const ex of [11, 23]) {
      c.beginPath();
      c.moveTo((ex - 2) * s, hy - 9 * s);
      c.lineTo((ex + 1) * s, hy - 14 * s);
      c.lineTo((ex + 3) * s, hy - 9 * s);
      c.closePath();
      c.fill();
    }

    // gold collar + guild bell
    c.strokeStyle = '#b91c1c';
    c.lineWidth = 2.6 * s;
    c.lineCap = 'round';
    c.beginPath();
    c.moveTo(9 * s, -13.2 * s);
    c.quadraticCurveTo(15 * s, -10.8 * s, 21 * s, -13.6 * s);
    c.stroke();
    c.fillStyle = '#fbbf24';
    c.beginPath();
    c.arc(15 * s, -11.4 * s, 2.6 * s, 0, TAU);
    c.fill();
    c.strokeStyle = '#92400e';
    c.lineWidth = 0.9 * s;
    c.stroke();
    c.fillStyle = '#78350f';
    c.beginPath();
    c.arc(15.2 * s, -10.4 * s, 0.8 * s, 0, TAU);
    c.fill();

    // muzzle + nose
    c.fillStyle = '#fef3c7';
    c.beginPath();
    c.ellipse(23 * s, hy + 4 * s, 6.5 * s, 4.5 * s, 0, 0, TAU);
    c.fill();
    c.fillStyle = '#fb7185';
    c.beginPath();
    c.moveTo(23 * s, hy + 1.5 * s);
    c.lineTo(26 * s, hy + 1.5 * s);
    c.lineTo(24.5 * s, hy + 3.5 * s);
    c.closePath();
    c.fill();

    // eyes
    if (zoom) {
      for (const ex of [14.5, 22]) {
        c.fillStyle = '#fffdf6';
        c.beginPath();
        c.arc(ex * s, hy - 2 * s, 3.4 * s, 0, TAU);
        c.fill();
        c.fillStyle = '#1a1426';
        c.beginPath();
        c.arc((ex + 0.6) * s, hy - 2 * s, 1.7 * s, 0, TAU);
        c.fill();
      }
    } else if (this.moving) {
      for (const ex of [14.5, 22]) {
        c.fillStyle = '#1a1426';
        c.beginPath();
        c.arc(ex * s, hy - 2 * s, 2 * s, 0, TAU);
        c.fill();
        c.fillStyle = 'rgba(255,255,255,0.9)';
        c.beginPath();
        c.arc((ex - 0.6) * s, hy - 2.6 * s, 0.6 * s, 0, TAU);
        c.fill();
      }
    } else {
      c.strokeStyle = '#1a1426';
      c.lineWidth = 1.8 * s;
      c.lineCap = 'round';
      for (const ex of [14.5, 22]) {
        c.beginPath();
        c.arc(ex * s, hy - 1.5 * s, 3.2 * s, 0.15 * Math.PI, 0.85 * Math.PI);
        c.stroke();
      }
    }

    // whiskers
    c.strokeStyle = 'rgba(255,255,255,0.55)';
    c.lineWidth = 1 * s;
    for (const dy of [-1, 1.5]) {
      c.beginPath();
      c.moveTo(26 * s, (hy + 3 + dy) * s);
      c.lineTo(35 * s, (hy + 2 + dy * 2) * s);
      c.stroke();
    }

    // little "!" while zooming
    if (zoom) {
      c.fillStyle = '#fde68a';
      c.font = `800 ${Math.max(12, Math.round(15 * s))}px ui-sans-serif, system-ui, sans-serif`;
      c.textAlign = 'left';
      c.textBaseline = 'middle';
      c.fillText('!', 30 * s, hy - 14 * s - Math.abs(Math.sin(ts / 80)) * 4 * s);
    }

    c.restore();
  }
}
