// Workshop Cat — mascot that naps on the rug, then gets zoomies when work fires.

import { TAU, clamp, rr } from './scene.js';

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
    this.state = 'alert'; // sleeping, dozing, alert, zoomies, sunbath, forge-nap-after-idle
    this.stateTs = 0; // timestamp of current state start
    this.inactiveSince = 0; // timestamp of last inactivity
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

    // --- State transitions on work event ---
    // If currently zooming or recently zoomed, stay in zoomies briefly
    if (this.state === 'zoomies') {
      // Transition out of zoomies after 5s of no target movement
      if (ts - this.stateTs > 5000) {
        // Transition based on time-of-day
        const hour = new Date(ts).getHours();
        if (hour >= 22 || hour < 6) {
          this.state = 'sleeping';
        } else if (hour >= 8 && hour < 18) {
          this.state = 'alert';
        } else {
          this.state = 'sunbath';
        }
      }
      return;
    }

    // Work event: enter zoomies state
    this.state = 'zoomies';
    this.stateTs = ts;
    this.inactiveSince = 0;
  }

  update(dt, ts, layout) {
    const home = layout.catHome;
    if (this.x == null) {
      this.x = home.x;
      this.y = home.y;
    }

    // --- State-specific behavior ---
    const hour = new Date(ts).getHours();
    const inactiveMs = ts - this.inactiveSince;

    switch (this.state) {
      case 'sleeping':
        // Cat is asleep on the rug, very gentle periodic movement
        this.x = home.x + Math.sin(ts / 2000) * 2 * layout.u;
        this.y = home.y + Math.cos(ts / 3000) * 3 * layout.u;
        this.dir = 1;
        this.hop = 0;
        this.zoomingNow = false;
        // Transition to dozing after 10s of sleep, or if activity detected
        if (inactiveMs > 10000) {
          this.state = 'dozing';
          this.inactiveSince = ts; // reset for dozing timer
        }
        break;

      case 'dozing':
        // Cat is half-asleep, very gentle movement toward home center
        this.x = home.x + Math.sin(ts / 1500) * 5 * layout.u;
        this.y = home.y + Math.cos(ts / 2500) * 4 * layout.u;
        this.dir = 1;
        this.hop = Math.abs(Math.sin(ts / 70)) * 2 * layout.u;
        this.zoomingNow = false;
        // Transition back to alert after 8s, or if work event comes
        if (inactiveMs > 8000) {
          this.state = 'alert';
          this.inactiveSince = ts;
        }
        break;

      case 'alert':
        // Existing normal behavior — fall through to zoom check below
        break;

      case 'zoomies':
        // Already handled above in the ts < this.zoomUntil check
        break;

      case 'sunbath':
        // Cat basks in a warm spot, gentle sway
        this.x = home.x + Math.sin(ts / 2500) * 3 * layout.u;
        this.y = home.y + Math.cos(ts / 3500) * 4 * layout.u;
        this.dir = 1;
        this.hop = Math.abs(Math.sin(ts / 500)) * 3 * layout.u;
        this.zoomingNow = false;
        // After 12s of sunbathing, transition to forge-nap-after-idle
        if (inactiveMs > 12000) {
          this.state = 'forge-nap-after-idle';
          this.inactiveSince = ts;
        }
        break;

      case 'forge-nap-after-idle':
        // Cat is napping after a period of inactivity
        this.x = home.x + Math.sin(ts / 2000) * 2 * layout.u;
        this.y = home.y + Math.cos(ts / 3000) * 3 * layout.u;
        this.dir = 1;
        this.hop = 0;
        this.zoomingNow = false;
        // After 6s, wake back to alert
        if (inactiveMs > 6000) {
          this.state = 'alert';
          this.inactiveSince = ts;
        }
        break;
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

    const ORANGE = '#f59e0b';
    const ORANGE_LIGHT = '#fbbf24';
    const ORANGE_MID = '#e8890c';
    const ORANGE_DARK = '#c2740c';
    const CREAM = '#fde9b8';
    const CREAM_DARK = '#f3cf86';
    const LINE = 'rgba(92,45,10,0.62)';

    c.save();
    c.fillStyle = 'rgba(0,0,0,0.3)';
    c.beginPath();
    c.ellipse(x - 1 * s, groundY + 2 * s, 29 * s, 6 * s, 0, 0, TAU);
    c.fill();
    c.restore();

    c.save();
    c.translate(x, groundY - this.hop);
    c.scale(this.dir, 1);

    if (zoom) {
      c.strokeStyle = 'rgba(253,224,71,0.35)';
      c.lineWidth = 2 * s;
      c.lineCap = 'round';
      for (let i = 0; i < 3; i++) {
        const yy = -10 * s - i * 7 * s;
        const off = ((ts / 50 + i * 11) % 22) * s;
        c.beginPath();
        c.moveTo(-38 * s - off, yy);
        c.lineTo(-26 * s - off, yy);
        c.stroke();
      }
    }

    const wag = zoom ? Math.sin(ts / 55) : Math.sin(ts / 900) * 0.35;

    // ---- tail (rises from the rump, cream tip) ----
    const tailBaseX = -21 * s;
    const tailBaseY = -18 * s;
    const tailTipX = (-42 + wag * 1.5) * s;
    const tailTipY = (-35 - wag * 6) * s;
    const tailCtrlX = (-37 + wag * 2) * s;
    const tailCtrlY = (-20 - wag * 2) * s;
    c.lineCap = 'round';
    c.strokeStyle = LINE;
    c.lineWidth = 8.2 * s;
    c.beginPath();
    c.moveTo(tailBaseX, tailBaseY);
    c.quadraticCurveTo(tailCtrlX, tailCtrlY, tailTipX, tailTipY);
    c.stroke();
    c.strokeStyle = ORANGE;
    c.lineWidth = 6.2 * s;
    c.beginPath();
    c.moveTo(tailBaseX, tailBaseY);
    c.quadraticCurveTo(tailCtrlX, tailCtrlY, tailTipX, tailTipY);
    c.stroke();
    c.fillStyle = CREAM;
    c.beginPath();
    c.arc(tailTipX, tailTipY, 3.2 * s, 0, TAU);
    c.fill();
    c.strokeStyle = LINE;
    c.lineWidth = 1.3 * s;
    c.stroke();

    // ---- far-side legs (darker, tucked behind for depth) ----
    c.strokeStyle = LINE;
    c.lineWidth = 1.2 * s;
    c.fillStyle = ORANGE_DARK;
    c.beginPath();
    c.ellipse(-18.5 * s, -13.5 * s, 8 * s, 8.4 * s, 0, 0, TAU);
    c.fill();
    c.stroke();
    c.fillStyle = CREAM_DARK;
    c.beginPath();
    c.ellipse(-17.8 * s, -2.4 * s, 5.4 * s, 2.6 * s, 0, 0, TAU);
    c.fill();
    c.stroke();

    c.strokeStyle = LINE;
    c.fillStyle = ORANGE_DARK;
    rr(c, 11.6 * s, -17 * s, 4.2 * s, 15 * s, 2 * s);
    c.fill();
    c.stroke();
    c.fillStyle = CREAM_DARK;
    c.beginPath();
    c.ellipse(13.7 * s, -2.3 * s, 4.3 * s, 2.4 * s, 0, 0, TAU);
    c.fill();
    c.stroke();

    // ---- torso ----
    const bodyGrad = c.createLinearGradient(0, -29 * s, 0, -5 * s);
    bodyGrad.addColorStop(0, ORANGE_LIGHT);
    bodyGrad.addColorStop(0.55, ORANGE);
    bodyGrad.addColorStop(1, ORANGE_MID);
    c.fillStyle = bodyGrad;
    c.strokeStyle = LINE;
    c.lineWidth = 1.4 * s;
    c.beginPath();
    c.ellipse(-2.5 * s, -17.5 * s, 18.2 * s, 11.4 * s, 0, 0, TAU);
    c.fill();
    c.stroke();

    // cream chest puff
    c.fillStyle = 'rgba(253,233,184,0.92)';
    c.beginPath();
    c.ellipse(9.8 * s, -15.6 * s, 5 * s, 6 * s, -0.15, 0, TAU);
    c.fill();

    // ---- near hind leg: round haunch + hind paw ----
    const haunchGrad = c.createLinearGradient(0, -26 * s, 0, -3 * s);
    haunchGrad.addColorStop(0, ORANGE_LIGHT);
    haunchGrad.addColorStop(0.5, ORANGE);
    haunchGrad.addColorStop(1, ORANGE_MID);
    c.fillStyle = haunchGrad;
    c.strokeStyle = LINE;
    c.lineWidth = 1.4 * s;
    c.beginPath();
    c.ellipse(-14.6 * s, -14.4 * s, 11.2 * s, 11 * s, 0, 0, TAU);
    c.fill();
    c.stroke();
    c.fillStyle = CREAM;
    c.beginPath();
    c.ellipse(-12.4 * s, -2.7 * s, 6.6 * s, 3.1 * s, 0, 0, TAU);
    c.fill();
    c.stroke();
    c.strokeStyle = 'rgba(120,60,10,0.45)';
    c.lineWidth = 1 * s;
    c.beginPath();
    c.moveTo(-8.2 * s, -3.8 * s);
    c.lineTo(-8.5 * s, -1.2 * s);
    c.stroke();

    // ---- near front leg + paw ----
    c.fillStyle = ORANGE;
    c.strokeStyle = LINE;
    c.lineWidth = 1.3 * s;
    rr(c, 5.9 * s, -18.5 * s, 4.8 * s, 16.5 * s, 2.3 * s);
    c.fill();
    c.stroke();
    c.fillStyle = CREAM;
    c.beginPath();
    c.ellipse(8.7 * s, -2.5 * s, 5 * s, 2.7 * s, 0, 0, TAU);
    c.fill();
    c.stroke();
    c.strokeStyle = 'rgba(120,60,10,0.45)';
    c.lineWidth = 1 * s;
    c.beginPath();
    c.moveTo(11.4 * s, -3.6 * s);
    c.lineTo(11.6 * s, -1.3 * s);
    c.stroke();

    // ---- tabby stripes along the back ----
    c.strokeStyle = ORANGE_DARK;
    c.lineWidth = 2.3 * s;
    c.lineCap = 'round';
    for (const sx of [-12, -5.5, 1]) {
      c.beginPath();
      c.moveTo(sx * s, -27.2 * s);
      c.quadraticCurveTo((sx + 1.2) * s, -25.4 * s, (sx + 0.8) * s, -22.8 * s);
      c.stroke();
    }

    // ---- ears (back first, then skull covers their bases) ----
    c.strokeStyle = LINE;
    c.lineWidth = 1.3 * s;
    c.fillStyle = ORANGE;
    c.beginPath();
    c.moveTo(11.8 * s, -33.4 * s);
    c.lineTo(15.4 * s, -44.4 * s);
    c.lineTo(21.6 * s, -36.6 * s);
    c.closePath();
    c.fill();
    c.stroke();
    c.fillStyle = '#fda4af';
    c.beginPath();
    c.moveTo(13.6 * s, -35.4 * s);
    c.lineTo(15.8 * s, -41.6 * s);
    c.lineTo(19.3 * s, -37.2 * s);
    c.closePath();
    c.fill();

    c.fillStyle = ORANGE;
    c.strokeStyle = LINE;
    c.lineWidth = 1.3 * s;
    c.beginPath();
    c.moveTo(22.8 * s, -36.6 * s);
    c.lineTo(28.4 * s, -43.4 * s);
    c.lineTo(31.4 * s, -32.8 * s);
    c.closePath();
    c.fill();
    c.stroke();
    c.fillStyle = '#fda4af';
    c.beginPath();
    c.moveTo(24.8 * s, -37.0 * s);
    c.lineTo(28.0 * s, -41.0 * s);
    c.lineTo(29.9 * s, -34.8 * s);
    c.closePath();
    c.fill();

    // ---- head ----
    const hx = 20.5 * s;
    const hy = -28.6 * s;
    const headGrad = c.createLinearGradient(0, -38 * s, 0, -19 * s);
    headGrad.addColorStop(0, ORANGE_LIGHT);
    headGrad.addColorStop(0.65, ORANGE);
    headGrad.addColorStop(1, ORANGE_MID);
    c.fillStyle = headGrad;
    c.strokeStyle = LINE;
    c.lineWidth = 1.4 * s;
    c.beginPath();
    c.ellipse(hx, hy, 10.3 * s, 9.5 * s, 0, 0, TAU);
    c.fill();
    c.stroke();

    // forehead tabby marks
    c.strokeStyle = ORANGE_DARK;
    c.lineWidth = 1.8 * s;
    c.lineCap = 'round';
    for (const dx of [-2.6, 0.3, 3.0]) {
      c.beginPath();
      c.moveTo((20.6 + dx) * s, -37.2 * s);
      c.lineTo((20.9 + dx * 1.28) * s, -33.8 * s);
      c.stroke();
    }

    // ---- collar + bell ----
    c.strokeStyle = '#b91c1c';
    c.lineWidth = 3.3 * s;
    c.lineCap = 'round';
    c.beginPath();
    c.moveTo(9 * s, -25 * s);
    c.quadraticCurveTo(11.2 * s, -20.2 * s, 16.6 * s, -18.6 * s);
    c.stroke();
    const bellX = 13.8 * s;
    const bellY = -19.9 * s;
    c.fillStyle = '#fbbf24';
    c.beginPath();
    c.arc(bellX, bellY, 2.8 * s, 0, TAU);
    c.fill();
    c.strokeStyle = '#92400e';
    c.lineWidth = 1 * s;
    c.stroke();
    c.fillStyle = '#78350f';
    c.beginPath();
    c.arc(bellX + 0.3 * s, bellY + 0.9 * s, 0.9 * s, 0, TAU);
    c.fill();
    c.fillStyle = 'rgba(255,255,255,0.7)';
    c.beginPath();
    c.arc(bellX - 0.9 * s, bellY - 1.0 * s, 0.7 * s, 0, TAU);
    c.fill();

    // ---- muzzle, nose, mouth ----
    c.fillStyle = '#fef0cf';
    c.beginPath();
    c.ellipse(24.6 * s, -24.4 * s, 6.4 * s, 4.2 * s, 0, 0, TAU);
    c.fill();
    c.fillStyle = '#fb7185';
    c.beginPath();
    c.moveTo(25.8 * s, -26.2 * s);
    c.lineTo(28.8 * s, -26.4 * s);
    c.lineTo(27.3 * s, -24.2 * s);
    c.closePath();
    c.fill();
    c.strokeStyle = 'rgba(120,40,50,0.5)';
    c.lineWidth = 0.8 * s;
    c.stroke();
    c.strokeStyle = 'rgba(92,45,10,0.55)';
    c.lineWidth = 1.1 * s;
    c.beginPath();
    c.moveTo(27.32 * s, -24.25 * s);
    c.quadraticCurveTo(26.2 * s, -22.4 * s, 24.6 * s, -23.4 * s);
    c.moveTo(27.32 * s, -24.25 * s);
    c.quadraticCurveTo(28.6 * s, -22.6 * s, 29.9 * s, -23.6 * s);
    c.stroke();

    // ---- eyes ----
    const eyes = [18.4, 25.6];
    const eyeY = -29.3;
    if (zoom) {
      for (const ex of eyes) {
        c.fillStyle = '#fffdf6';
        c.beginPath();
        c.arc(ex * s, eyeY * s, 3.4 * s, 0, TAU);
        c.fill();
        c.strokeStyle = LINE;
        c.lineWidth = 0.9 * s;
        c.stroke();
        c.fillStyle = '#1a1426';
        c.beginPath();
        c.arc((ex + 0.7) * s, (eyeY + 0.1) * s, 1.9 * s, 0, TAU);
        c.fill();
        c.fillStyle = 'rgba(255,255,255,0.9)';
        c.beginPath();
        c.arc((ex + 0.1) * s, (eyeY - 0.8) * s, 0.8 * s, 0, TAU);
        c.fill();
      }
    } else if (this.moving) {
      for (const ex of eyes) {
        c.fillStyle = '#1a1426';
        c.beginPath();
        c.arc(ex * s, eyeY * s, 2 * s, 0, TAU);
        c.fill();
        c.fillStyle = 'rgba(255,255,255,0.9)';
        c.beginPath();
        c.arc((ex - 0.6) * s, (eyeY - 0.7) * s, 0.65 * s, 0, TAU);
        c.fill();
      }
    } else {
      c.strokeStyle = '#1a1426';
      c.lineWidth = 1.8 * s;
      c.lineCap = 'round';
      for (const ex of eyes) {
        c.beginPath();
        c.arc(ex * s, (eyeY - 0.4) * s, 3 * s, 0.15 * Math.PI, 0.85 * Math.PI);
        c.stroke();
      }
    }

    // ---- whiskers ----
    c.strokeStyle = 'rgba(255,255,255,0.65)';
    c.lineWidth = 1 * s;
    c.beginPath();
    c.moveTo(29.2 * s, -25.4 * s);
    c.lineTo(37.4 * s, -27.2 * s);
    c.moveTo(29.6 * s, -23.6 * s);
    c.lineTo(38 * s, -23.2 * s);
    c.moveTo(28.8 * s, -22.6 * s);
    c.lineTo(36.4 * s, -20.4 * s);
    c.stroke();

    // little "!" while zooming
    if (zoom) {
      c.fillStyle = '#fde68a';
      c.font = `800 ${Math.max(12, Math.round(15 * s))}px ui-sans-serif, system-ui, sans-serif`;
      c.textAlign = 'left';
      c.textBaseline = 'middle';
      c.fillText('!', 34.5 * s, -48 * s - Math.abs(Math.sin(ts / 80)) * 4 * s);
    }

    c.restore();
  }
}
