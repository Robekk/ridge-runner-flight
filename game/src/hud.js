// hud.js — everything the pilot reads: speed/altitude tapes, compass,
// fuel + damage, objective, next-gate marker, valley minimap, the lit
// six-gauge cockpit panel, and the briefing / debrief / pause boards.

import { clamp, lerp, rad2deg, rgbCss } from './math.js';
import { KNOTS, FEET } from './config.js';
import { MISSIONS } from './missions.js';

const INK = '#eef4fa';
const DIM = 'rgba(238,244,250,0.62)';
const AMBER = '#ffb030';
const RED = '#ff5040';
const GREEN = '#5ae08c';
const PANEL_BG = 'rgba(10,16,24,0.55)';

function panel(ctx, x, y, w, h, r = 8) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.fillStyle = PANEL_BG;
  ctx.fill();
  ctx.strokeStyle = 'rgba(160,190,220,0.28)';
  ctx.lineWidth = 1;
  ctx.stroke();
}

function text(ctx, str, x, y, size, color = INK, align = 'left', weight = 600) {
  ctx.font = `${weight} ${size}px system-ui, sans-serif`;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillText(str, x, y);
}

// --- minimap (pre-rendered once per terrain) ---
export function makeMinimap(terrain) {
  const S = 148;
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const ctx = c.getContext('2d');
  const N = 37;
  const cell = S / N;
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const x = -6500 + (i / (N - 1)) * 13000;
      const z = 6500 - (j / (N - 1)) * 13000; // north up
      const h = terrain.heightAt(x, z);
      let col;
      if (h > 1400) col = '#e8edf2';
      else if (h > 800) col = '#8a7a68';
      else if (h > 420) col = '#7d8f57';
      else col = '#5d8f4e';
      ctx.fillStyle = col;
      ctx.fillRect(i * cell, j * cell, cell + 1, cell + 1);
    }
  }
  return c;
}

function drawMinimap(ctx, game, x, y, size) {
  const map = game.minimap;
  if (!map) return;
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(x, y, size, size, 8);
  ctx.clip();
  ctx.drawImage(map, x, y, size, size);
  const toMap = (wx, wz) => ({
    x: x + ((wx + 6500) / 13000) * size,
    y: y + ((6500 - wz) / 13000) * size,
  });
  // Strips
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = 2;
  for (const key of ['home', 'far']) {
    const st = game.terrain.strips[key];
    const a = toMap(st.cx, st.southZ);
    const b = toMap(st.cx, st.northZ);
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
  }
  // Rings
  if (game.run && game.run.rings.length) {
    for (const r of game.run.rings) {
      const p = toMap(r.pos.x, r.pos.z);
      ctx.fillStyle = r.passed ? GREEN : r.index === game.run.nextRing ? AMBER : 'rgba(255,200,120,0.7)';
      ctx.beginPath();
      ctx.arc(p.x, p.y, r.index === game.run.nextRing ? 3.4 : 2.2, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  // Camps (Valley Drop)
  if (game.run && game.run.camps && game.run.camps.length) {
    for (const c of game.run.camps) {
      const p = toMap(c.pos.x, c.pos.z);
      ctx.fillStyle = c.delivered ? GREEN : '#ff9a3c';
      ctx.beginPath();
      ctx.arc(p.x, p.y, 3, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,0.4)';
      ctx.lineWidth = 1;
      ctx.stroke();
    }
  }
  // Aircraft
  const s = game.state;
  const p = toMap(s.pos.x, s.pos.z);
  ctx.save();
  ctx.translate(p.x, p.y);
  ctx.rotate(s.heading);
  ctx.fillStyle = '#fff';
  ctx.beginPath();
  ctx.moveTo(0, -6);
  ctx.lineTo(4, 5);
  ctx.lineTo(0, 2.4);
  ctx.lineTo(-4, 5);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
  ctx.restore();
  ctx.strokeStyle = 'rgba(160,190,220,0.35)';
  ctx.beginPath();
  ctx.roundRect(x, y, size, size, 8);
  ctx.stroke();
  text(ctx, 'N', x + size - 10, y + 10, 10, INK, 'center', 700);
}

// --- tapes ---
function drawSpeedTape(ctx, s, x, y, h) {
  const kt = s.speed * KNOTS;
  panel(ctx, x, y, 64, h);
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(x, y, 64, h, 8);
  ctx.clip();
  const pxPerKt = 2.6;
  const cy = y + h / 2;
  for (let v = Math.floor((kt - 60) / 10) * 10; v < kt + 60; v += 10) {
    if (v < 0) continue;
    const yy = cy - (v - kt) * pxPerKt;
    ctx.strokeStyle = v % 20 === 0 ? INK : DIM;
    ctx.beginPath();
    ctx.moveTo(x + 40, yy);
    ctx.lineTo(x + (v % 20 === 0 ? 58 : 50), yy);
    ctx.stroke();
    if (v % 20 === 0) text(ctx, String(v), x + 36, yy, 11, DIM, 'right');
  }
  // Stall band
  const stallKt = 22 * KNOTS;
  const sy = cy - (stallKt - kt) * pxPerKt;
  ctx.fillStyle = 'rgba(255,80,64,0.5)';
  ctx.fillRect(x + 52, sy, 6, h);
  ctx.restore();
  ctx.fillStyle = '#0a1018';
  ctx.fillRect(x + 6, cy - 13, 52, 26);
  ctx.strokeStyle = AMBER;
  ctx.strokeRect(x + 6, cy - 13, 52, 26);
  text(ctx, String(Math.round(kt)), x + 32, cy, 17, INK, 'center', 700);
  text(ctx, 'KT', x + 32, y + 14, 10, DIM, 'center');
}

function drawAltTape(ctx, s, x, y, h) {
  const ft = s.pos.y * FEET;
  panel(ctx, x, y, 72, h);
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(x, y, 72, h, 8);
  ctx.clip();
  const pxPerFt = 0.16;
  const cy = y + h / 2;
  for (let v = Math.floor((ft - 700) / 100) * 100; v < ft + 700; v += 100) {
    if (v < 0) continue;
    const yy = cy - (v - ft) * pxPerFt;
    ctx.strokeStyle = v % 500 === 0 ? INK : DIM;
    ctx.beginPath();
    ctx.moveTo(x + 6, yy);
    ctx.lineTo(x + (v % 500 === 0 ? 24 : 16), yy);
    ctx.stroke();
    if (v % 500 === 0) text(ctx, String(v), x + 28, yy, 10, DIM, 'left');
  }
  ctx.restore();
  ctx.fillStyle = '#0a1018';
  ctx.fillRect(x + 8, cy - 13, 56, 26);
  ctx.strokeStyle = AMBER;
  ctx.strokeRect(x + 8, cy - 13, 56, 26);
  text(ctx, String(Math.round(ft / 10) * 10), x + 36, cy, 15, INK, 'center', 700);
  text(ctx, `AGL ${Math.max(0, Math.round(s.agl))} m`, x + 36, y + h - 12, 10, s.agl < 60 ? AMBER : DIM, 'center');
  text(ctx, 'FT', x + 36, y + 14, 10, DIM, 'center');
}

function drawCompass(ctx, s, cx, y, w) {
  panel(ctx, cx - w / 2, y, w, 34);
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(cx - w / 2, y, w, 34, 8);
  ctx.clip();
  const hdg = ((rad2deg(s.heading) % 360) + 360) % 360;
  const pxPerDeg = 3.2;
  const labels = { 0: 'N', 45: 'NE', 90: 'E', 135: 'SE', 180: 'S', 225: 'SW', 270: 'W', 315: 'NW' };
  for (let d = Math.floor((hdg - 60) / 5) * 5; d < hdg + 60; d += 5) {
    const dd = ((d % 360) + 360) % 360;
    const xx = cx + (d - hdg) * pxPerDeg;
    if (labels[dd]) {
      text(ctx, labels[dd], xx, y + 12, 12, dd === 0 ? AMBER : INK, 'center', 700);
    } else if (dd % 30 === 0) {
      text(ctx, String(dd / 10), xx, y + 12, 10, DIM, 'center');
    }
    ctx.strokeStyle = DIM;
    ctx.beginPath();
    ctx.moveTo(xx, y + 24);
    ctx.lineTo(xx, y + (dd % 30 === 0 ? 31 : 28));
    ctx.stroke();
  }
  ctx.restore();
  ctx.fillStyle = AMBER;
  ctx.beginPath();
  ctx.moveTo(cx - 6, y + 2);
  ctx.lineTo(cx + 6, y + 2);
  ctx.lineTo(cx, y + 10);
  ctx.closePath();
  ctx.fill();
  text(ctx, `${String(Math.round(hdg)).padStart(3, '0')}°`, cx, y + 44, 13, INK, 'center', 700);
}

function bar(ctx, x, y, w, frac, color, label, value) {
  text(ctx, label, x, y + 6, 10, DIM, 'left', 700);
  ctx.fillStyle = 'rgba(255,255,255,0.14)';
  ctx.fillRect(x + 44, y, w, 11);
  ctx.fillStyle = color;
  ctx.fillRect(x + 44, y, w * clamp(frac, 0, 1), 11);
  text(ctx, value, x + 48 + w, y + 6, 11, INK, 'left', 700);
}

function drawGateMarker(ctx, game, projector) {
  const run = game.run;
  if (!run || run.complete) return;
  // The marker tracks the next gate in Ring Run, or the next camp still
  // waiting for its crate in Valley Drop.
  let targetPos = null;
  if (run.rings.length && run.rings[run.nextRing]) targetPos = run.rings[run.nextRing].pos;
  else if (run.nextCamp && run.nextCamp()) targetPos = run.nextCamp().pos;
  if (!targetPos) return;
  const ring = { pos: targetPos };
  const s = game.state;
  const dist = Math.hypot(ring.pos.x - s.pos.x, ring.pos.y - s.pos.y, ring.pos.z - s.pos.z);
  const p = projector(ring.pos);
  const w = ctx.canvas.width;
  const h = ctx.canvas.height;
  const cx = w / 2;
  const cy = h / 2;
  let x = p.x;
  let y = p.y;
  let offscreen = p.behind || x < 30 || x > w - 30 || y < 30 || y > h - 30;
  if (offscreen) {
    // Direction from heading error + pitch error.
    const bearing = Math.atan2(ring.pos.x - s.pos.x, ring.pos.z - s.pos.z);
    let err = bearing - s.heading;
    while (err > Math.PI) err -= Math.PI * 2;
    while (err < -Math.PI) err += Math.PI * 2;
    const dy = clamp((s.pos.y - ring.pos.y) / 900, -0.6, 0.6);
    x = cx + Math.sin(err) * w * 0.36;
    y = cy + dy * h * 0.3 + (Math.abs(err) > 2.4 ? h * 0.18 : 0);
    x = clamp(x, 44, w - 44);
    y = clamp(y, 60, h - 60);
  }
  ctx.save();
  ctx.strokeStyle = AMBER;
  ctx.lineWidth = 2;
  ctx.translate(x, y);
  ctx.rotate(Math.PI / 4);
  ctx.strokeRect(-9, -9, 18, 18);
  ctx.restore();
  text(ctx, `${Math.round(dist)} m`, x, y + 24, 11, AMBER, 'center', 700);
}

export function drawHUD(ctx, game, projector) {
  const w = ctx.canvas.width;
  const h = ctx.canvas.height;
  const s = game.state;
  const run = game.run;
  const cockpit = game.view === 'cockpit';
  const tapeY = h * 0.3;
  const tapeH = h * 0.34;

  drawSpeedTape(ctx, s, 16, tapeY, tapeH);
  drawAltTape(ctx, s, w - 88, tapeY, tapeH);
  drawCompass(ctx, s, w / 2, 14, Math.min(360, w * 0.42));
  drawMinimap(ctx, game, w - 164, 14, 148);

  // Objective + mission state, top-left.
  panel(ctx, 16, 14, 300, 96);
  text(ctx, run ? run.mission.name.toUpperCase() : 'RIDGE RUNNER', 28, 32, 13, AMBER, 'left', 800);
  const obj = run ? run.objective(s) : '';
  wrapText(ctx, obj, 28, 54, 276, 13, INK);
  if (run && (run.timerRunning || run.timer > 0)) {
    const t = run.timer;
    text(ctx, `T+${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`, 28, 94, 12, DIM, 'left', 700);
  }
  if (run && run.rings.length) {
    text(ctx, `GATES ${run.nextRing}/8`, 120, 94, 12, DIM, 'left', 700);
  }
  if (run && run.camps && run.camps.length) {
    const done = run.camps.filter((c) => c.delivered).length;
    text(ctx, `CAMPS ${done}/3 · CRATES ${run.cratesAboard}`, 120, 94, 12, DIM, 'left', 700);
  }

  // Fuel / damage / throttle cluster, bottom-left (above the panel in cockpit).
  const clusterY = cockpit ? h * 0.68 : h - 96;
  panel(ctx, 16, clusterY, 264, 82);
  bar(ctx, 26, clusterY + 12, 130, s.fuel / 100, s.fuel < 18 ? RED : s.fuel < 35 ? AMBER : GREEN, 'FUEL', `${Math.round(s.fuel)}%`);
  bar(ctx, 26, clusterY + 34, 130, s.damage / 100, s.damage > 55 ? RED : s.damage > 25 ? AMBER : '#7fb2d9', 'DMG', `${Math.round(s.damage)}%`);
  bar(ctx, 26, clusterY + 56, 130, s.throttle, '#d9e6f2', 'THR', `${Math.round(s.throttle * 100)}%`);

  // Gear + service flags.
  const flagX = cockpit ? w - 230 : w - 230;
  const flagY = cockpit ? h * 0.68 : h - 96;
  panel(ctx, flagX, flagY, 214, 82);
  text(ctx, s.gearDown ? 'GEAR DOWN' : 'GEAR UP', flagX + 14, flagY + 22, 13, s.gearDown ? GREEN : AMBER, 'left', 800);
  text(ctx, s.onGround ? (s.groundStrip ? `ON ${s.groundStrip.name.toUpperCase()}` : 'ON TERRAIN') : `V/S ${s.vy >= 0 ? '+' : ''}${s.vy.toFixed(1)} m/s`, flagX + 14, flagY + 44, 12, INK, 'left', 600);
  if (game.servicing) text(ctx, 'REFUEL + REPAIR…', flagX + 14, flagY + 66, 12, GREEN, 'left', 800);
  else if (s.fuel <= 0) text(ctx, 'ENGINE OUT', flagX + 14, flagY + 66, 12, RED, 'left', 800);
  else if (!s.onGround && s.lift > 0.7) text(ctx, `RIDGE LIFT +${s.lift.toFixed(1)}`, flagX + 14, flagY + 66, 12, '#7fd4ff', 'left', 800);
  else text(ctx, `${game.view === 'cockpit' ? 'COCKPIT' : 'CHASE'} · C`, flagX + 14, flagY + 66, 11, DIM, 'left', 600);

  drawGateMarker(ctx, game, projector);

  // Centre warnings.
  const cx = w / 2;
  if (s.stalled && !s.onGround) {
    if (Math.sin(performance.now() / 160) > -0.4) {
      text(ctx, 'STALL', cx, h * 0.24, 34, RED, 'center', 900);
    }
  } else if (!s.onGround && s.agl < 55 && s.vy < -4.5 && !s.gearDown) {
    text(ctx, 'GEAR UP — PULL UP', cx, h * 0.24, 26, RED, 'center', 900);
  } else if (!s.onGround && s.agl < 45 && s.vy < -5) {
    text(ctx, 'PULL UP', cx, h * 0.24, 28, RED, 'center', 900);
  }
  if (s.fuel > 0 && s.fuel < 15 && !s.onGround) {
    text(ctx, 'LOW FUEL', cx, h * 0.24 + 34, 16, AMBER, 'center', 800);
  }

  // Transient message (ring passed, touchdown quality…).
  if (game.message && performance.now() < game.message.until) {
    text(ctx, game.message.text, cx, h * 0.32, 22, game.message.color || INK, 'center', 800);
  }
}

function wrapText(ctx, str, x, y, maxW, size, color) {
  ctx.font = `600 ${size}px system-ui, sans-serif`;
  const words = str.split(' ');
  let line = '';
  let yy = y;
  for (const word of words) {
    const test = line ? `${line} ${word}` : word;
    if (ctx.measureText(test).width > maxW && line) {
      text(ctx, line, x, yy, size, color, 'left', 600);
      line = word;
      yy += size + 5;
    } else line = test;
  }
  if (line) text(ctx, line, x, yy, size, color, 'left', 600);
}

// --- cockpit instrument panel ---
function gaugeBezel(ctx, x, y, r, palette) {
  if (palette.panelGlow > 0.4) {
    const g = ctx.createRadialGradient(x, y, r * 0.4, x, y, r * 1.5);
    g.addColorStop(0, 'rgba(255,176,80,0.20)');
    g.addColorStop(1, 'rgba(255,176,80,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, r * 1.5, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = '#05080c';
  ctx.beginPath();
  ctx.arc(x, y, r + 4, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#3a4552';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.fillStyle = '#0d141d';
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
}

function needle(ctx, x, y, r, angle, color = '#ffd9a0', len = 0.82) {
  ctx.strokeStyle = color;
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.moveTo(x - Math.sin(angle) * r * 0.16, y + Math.cos(angle) * r * 0.16);
  ctx.lineTo(x + Math.sin(angle) * r * len, y - Math.cos(angle) * r * len);
  ctx.stroke();
  ctx.fillStyle = '#d9e6f2';
  ctx.beginPath();
  ctx.arc(x, y, 3.2, 0, Math.PI * 2);
  ctx.fill();
}

function dialTicks(ctx, x, y, r, ticks, labels) {
  ctx.strokeStyle = 'rgba(220,232,244,0.8)';
  ctx.lineWidth = 1.4;
  for (const t of ticks) {
    const a = t.angle;
    ctx.beginPath();
    ctx.moveTo(x + Math.sin(a) * r * 0.82, y - Math.cos(a) * r * 0.82);
    ctx.lineTo(x + Math.sin(a) * r * 0.95, y - Math.cos(a) * r * 0.95);
    ctx.stroke();
    if (t.label) text(ctx, t.label, x + Math.sin(a) * r * 0.64, y - Math.cos(a) * r * 0.64, 9, DIM, 'center', 600);
  }
  if (labels) text(ctx, labels, x, y + r * 0.52, 8.5, DIM, 'center', 700);
}

export function drawPanel(ctx, game) {
  const w = ctx.canvas.width;
  const h = ctx.canvas.height;
  const s = game.state;
  const palette = game.palette;
  const panelH = h * 0.235;
  const panelY = h - panelH;

  // Glareshield + panel body.
  ctx.fillStyle = '#14181e';
  ctx.beginPath();
  ctx.moveTo(0, panelY + 10);
  ctx.quadraticCurveTo(w / 2, panelY - 14, w, panelY + 10);
  ctx.lineTo(w, h);
  ctx.lineTo(0, h);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.06)';
  ctx.fillRect(0, panelY + 8, w, 2);

  const r = Math.min(panelH * 0.36, w * 0.052);
  const cy = panelY + panelH * 0.52;
  const xs = [0.24, 0.345, 0.45, 0.555, 0.66, 0.765].map((f) => w * f);
  const kt = s.speed * KNOTS;
  const ft = s.pos.y * FEET;
  const hdg = ((rad2deg(s.heading) % 360) + 360) % 360;

  // 1 — Airspeed
  gaugeBezel(ctx, xs[0], cy, r, palette);
  const asiTicks = [];
  for (let v = 0; v <= 180; v += 20) {
    asiTicks.push({ angle: (-135 + (v / 180) * 270) * (Math.PI / 180), label: v % 40 === 0 ? String(v) : null });
  }
  dialTicks(ctx, xs[0], cy, r, asiTicks, 'KNOTS');
  needle(ctx, xs[0], cy, r, (-135 + clamp(kt, 0, 180) / 180 * 270) * (Math.PI / 180));

  // 2 — Attitude indicator
  gaugeBezel(ctx, xs[1], cy, r, palette);
  ctx.save();
  ctx.beginPath();
  ctx.arc(xs[1], cy, r - 2, 0, Math.PI * 2);
  ctx.clip();
  ctx.translate(xs[1], cy);
  ctx.rotate(-s.roll);
  const pitchPx = clamp(rad2deg(s.pitch), -30, 30) * (r / 30);
  ctx.fillStyle = '#3d7ab5';
  ctx.fillRect(-r * 1.4, -r * 1.4 + pitchPx, r * 2.8, r * 1.4);
  ctx.fillStyle = '#7a5a38';
  ctx.fillRect(-r * 1.4, pitchPx, r * 2.8, r * 1.4);
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(-r * 1.4, pitchPx);
  ctx.lineTo(r * 1.4, pitchPx);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(255,255,255,0.6)';
  ctx.lineWidth = 1.2;
  for (const d of [-20, -10, 10, 20]) {
    const yy = pitchPx - (d * r) / 30;
    ctx.beginPath();
    ctx.moveTo(-r * 0.3, yy);
    ctx.lineTo(r * 0.3, yy);
    ctx.stroke();
  }
  ctx.restore();
  // Fixed aircraft symbol
  ctx.strokeStyle = '#ffd9a0';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(xs[1] - r * 0.55, cy);
  ctx.lineTo(xs[1] - r * 0.16, cy);
  ctx.lineTo(xs[1], cy + r * 0.1);
  ctx.lineTo(xs[1] + r * 0.16, cy);
  ctx.lineTo(xs[1] + r * 0.55, cy);
  ctx.stroke();
  text(ctx, 'ATTITUDE', xs[1], cy + r * 0.62, 8.5, DIM, 'center', 700);

  // 3 — Altimeter
  gaugeBezel(ctx, xs[2], cy, r, palette);
  const altTicks = [];
  for (let v = 0; v < 10; v++) altTicks.push({ angle: (v / 10) * Math.PI * 2, label: String(v) });
  dialTicks(ctx, xs[2], cy, r, altTicks, 'ALT ×100 FT');
  needle(ctx, xs[2], cy, r, ((ft % 1000) / 1000) * Math.PI * 2, '#ffd9a0', 0.86);
  needle(ctx, xs[2], cy, r, ((ft % 10000) / 10000) * Math.PI * 2, '#d9e6f2', 0.55);

  // 4 — Heading gyro
  gaugeBezel(ctx, xs[3], cy, r, palette);
  ctx.save();
  ctx.beginPath();
  ctx.arc(xs[3], cy, r - 2, 0, Math.PI * 2);
  ctx.clip();
  const card = { 0: 'N', 90: 'E', 180: 'S', 270: 'W' };
  for (let d = 0; d < 360; d += 30) {
    const a = (d - hdg) * (Math.PI / 180);
    const xx = xs[3] + Math.sin(a) * r * 0.68;
    const yy = cy - Math.cos(a) * r * 0.68;
    text(ctx, card[d] || String(d / 10), xx, yy, 10, card[d] ? INK : DIM, 'center', 700);
  }
  ctx.restore();
  ctx.fillStyle = AMBER;
  ctx.beginPath();
  ctx.moveTo(xs[3] - 5, cy - r + 2);
  ctx.lineTo(xs[3] + 5, cy - r + 2);
  ctx.lineTo(xs[3], cy - r + 11);
  ctx.closePath();
  ctx.fill();
  text(ctx, 'HEADING', xs[3], cy + r * 0.55, 8.5, DIM, 'center', 700);

  // 5 — Vertical speed
  gaugeBezel(ctx, xs[4], cy, r, palette);
  const vsTicks = [];
  for (let v = -10; v <= 10; v += 2) {
    vsTicks.push({ angle: (v / 10) * 2.2, label: v % 4 === 0 ? String(Math.abs(v)) : null });
  }
  dialTicks(ctx, xs[4], cy, r, vsTicks, 'V/S m/s');
  needle(ctx, xs[4], cy, r, clamp(s.vy, -12, 12) / 10 * 2.2);

  // 6 — Fuel
  gaugeBezel(ctx, xs[5], cy, r, palette);
  const fuelTicks = [
    { angle: -2.2, label: 'E' },
    { angle: -1.1, label: '¼' },
    { angle: 0, label: '½' },
    { angle: 1.1, label: '¾' },
    { angle: 2.2, label: 'F' },
  ];
  dialTicks(ctx, xs[5], cy, r, fuelTicks, 'FUEL');
  needle(ctx, xs[5], cy, r, -2.2 + (s.fuel / 100) * 4.4, s.fuel < 18 ? RED : '#ffd9a0');

  // Throttle quadrant + warning lamps (right of the six-pack).
  const qx = w * 0.845;
  text(ctx, 'THR', qx + 8, panelY + panelH * 0.22, 9, DIM, 'center', 700);
  ctx.fillStyle = '#05080c';
  ctx.fillRect(qx, panelY + panelH * 0.3, 16, panelH * 0.5);
  ctx.fillStyle = AMBER;
  const thrH = panelH * 0.5 * s.throttle;
  ctx.fillRect(qx + 2, panelY + panelH * 0.3 + panelH * 0.5 - thrH, 12, thrH);

  const lamp = (x, y, label, on, color) => {
    ctx.fillStyle = on ? color : '#232a33';
    ctx.beginPath();
    ctx.roundRect(x, y, 52, 18, 4);
    ctx.fill();
    text(ctx, label, x + 26, y + 9, 9, on ? '#0a0f14' : DIM, 'center', 800);
  };
  const lx = w * 0.885;
  lamp(lx, panelY + panelH * 0.2, 'STALL', s.stalled && !s.onGround, RED);
  lamp(lx, panelY + panelH * 0.2 + 24, 'GEAR', s.gearDown, GREEN);
  lamp(lx, panelY + panelH * 0.2 + 48, 'FUEL', s.fuel < 18, AMBER);
  lamp(lx, panelY + panelH * 0.2 + 72, 'DMG', s.damage > 30, RED);

  text(ctx, 'RIDGE RUNNER', w * 0.1, cy, 13, 'rgba(220,232,244,0.5)', 'center', 800);
  text(ctx, 'C view · P pause · R restart', w * 0.1, cy + 20, 9, DIM, 'center', 600);
}

// --- boards ---
export function drawBriefing(ctx, game) {
  const w = ctx.canvas.width;
  const h = ctx.canvas.height;
  ctx.fillStyle = 'rgba(6,12,20,0.62)';
  ctx.fillRect(0, 0, w, h);
  const bw = Math.min(860, w * 0.92);
  const bh = Math.min(648, h * 0.94);
  const bx = (w - bw) / 2;
  const by = (h - bh) / 2;
  panel(ctx, bx, by, bw, bh, 14);
  text(ctx, 'RIDGE RUNNER', bx + bw / 2, by + 42, 34, INK, 'center', 900);
  text(ctx, 'An alpine valley. Two strips. One ridge between them.', bx + bw / 2, by + 72, 14, DIM, 'center', 500);

  const sel = game.selectedMission;
  let y = by + 116;
  for (const m of MISSIONS) {
    const active = m.id === sel;
    if (active) {
      ctx.fillStyle = 'rgba(255,176,48,0.14)';
      ctx.beginPath();
      ctx.roundRect(bx + 24, y - 18, bw - 48, 40, 8);
      ctx.fill();
      ctx.strokeStyle = AMBER;
      ctx.stroke();
    }
    text(ctx, `[${m.key}]`, bx + 44, y + 2, 15, active ? AMBER : DIM, 'left', 800);
    text(ctx, m.name, bx + 92, y + 2, 16, active ? INK : DIM, 'left', 800);
    text(ctx, m.tagline, bx + 92, y + 22, 12, DIM, 'left', 500);
    y += 47;
  }
  const mission = MISSIONS.find((m) => m.id === sel);
  y += 6;
  for (const line of mission.brief) {
    text(ctx, line, bx + 44, y, 13.5, INK, 'left', 500);
    y += 21;
  }
  y += 8;
  text(ctx, 'CONTROLS', bx + 44, y, 12, AMBER, 'left', 800);
  y += 22;
  const controls = [
    'W/S or ↑/↓ — pitch · A/D or ←/→ — bank · mouse steers too',
    'Shift/Ctrl or wheel — throttle · Space — brake · G — gear',
    'X or click — drop crate (Valley Drop) · C — cockpit/chase',
    'P/Esc — pause · R — restart · M — mute',
  ];
  for (const line of controls) {
    text(ctx, line, bx + 44, y, 12.5, DIM, 'left', 500);
    y += 19;
  }
  y += 10;
  text(ctx, 'ENTER — fly', bx + bw / 2, y, 18, AMBER, 'center', 900);
}

export function drawDebrief(ctx, game) {
  const w = ctx.canvas.width;
  const h = ctx.canvas.height;
  const run = game.run;
  ctx.fillStyle = 'rgba(6,12,20,0.58)';
  ctx.fillRect(0, 0, w, h);
  const bw = Math.min(560, w * 0.9);
  const bh = Math.min(470, h * 0.88);
  const bx = (w - bw) / 2;
  const by = (h - bh) / 2;
  panel(ctx, bx, by, bw, bh, 14);
  text(ctx, run.failed ? 'MISSION FAILED' : 'MISSION COMPLETE', bx + bw / 2, by + 44, 26, run.failed ? RED : GREEN, 'center', 900);
  text(ctx, run.mission.name, bx + bw / 2, by + 74, 15, DIM, 'center', 600);
  if (run.failed) text(ctx, run.failReason, bx + bw / 2, by + 100, 14, AMBER, 'center', 700);

  let y = by + 140;
  for (const [label, value] of run.lines) {
    text(ctx, label, bx + 48, y, 14, DIM, 'left', 600);
    text(ctx, String(value), bx + bw - 48, y, 14, INK, 'right', 700);
    y += 26;
  }
  y += 12;
  ctx.strokeStyle = 'rgba(160,190,220,0.3)';
  ctx.beginPath();
  ctx.moveTo(bx + 48, y);
  ctx.lineTo(bx + bw - 48, y);
  ctx.stroke();
  y += 34;
  text(ctx, 'SCORE', bx + 48, y, 15, DIM, 'left', 800);
  text(ctx, `${run.score} / ${run.maxScore}`, bx + bw - 48, y, 20, INK, 'right', 900);
  y += 40;
  if (!run.failed) {
    text(ctx, 'GRADE', bx + 48, y, 15, DIM, 'left', 800);
    text(ctx, run.grade || '—', bx + bw - 48, y, 30, AMBER, 'right', 900);
  }
  text(ctx, 'R — fly it again · ENTER — mission board', bx + bw / 2, by + bh - 28, 13, AMBER, 'center', 800);
}

export function drawPause(ctx, game) {
  const w = ctx.canvas.width;
  const h = ctx.canvas.height;
  ctx.fillStyle = 'rgba(6,12,20,0.55)';
  ctx.fillRect(0, 0, w, h);
  panel(ctx, w / 2 - 240, h / 2 - 150, 480, 300, 14);
  text(ctx, 'PAUSED', w / 2, h / 2 - 108, 28, INK, 'center', 900);
  const lines = [
    'W/S or ↑/↓ — pitch · A/D or ←/→ — bank · mouse steers',
    'Shift/Ctrl or wheel — throttle · Space — brake · G — gear',
    'C — cockpit/chase · R — restart mission · M — mute',
    '',
    'P / Esc — resume · Enter — mission board',
  ];
  let y = h / 2 - 58;
  for (const line of lines) {
    text(ctx, line, w / 2, y, 13.5, DIM, 'center', 600);
    y += 26;
  }
}
