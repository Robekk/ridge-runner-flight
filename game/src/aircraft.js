// aircraft.js — the Ridge Runner: a built-looking low-poly taildragger-ish
// bush plane (tapered fuselage rings, greenhouse canopy, dihedral wing,
// spinning prop blur, nav lights, retractable gear) plus the cockpit
// interior (cowl, wing roots, canopy frame) drawn around the pilot's view.

import { LIVERY } from './config.js';
import { v3, vadd, vscale, vcross, vsub, vnorm, vdot, mixColor } from './math.js';
import { aircraftBasis } from './flight-model.js';

// Local space: x = right, y = up, z = forward (nose +z). Metres.
function buildLocalMesh() {
  const faces = [];
  const add = (pts, color) => faces.push({ pts, color });

  // Fuselage: 8-sided rings from spinner to tail post.
  const rings = [
    { z: 2.62, r: 0.1 },
    { z: 2.3, r: 0.34 },
    { z: 1.6, r: 0.46 },
    { z: 0.7, r: 0.52 },
    { z: -0.6, r: 0.5 },
    { z: -1.8, r: 0.38 },
    { z: -2.8, r: 0.22 },
    { z: -3.5, r: 0.09 },
  ];
  const SEG = 8;
  const ringPt = (ring, k) => {
    const a = (k / SEG) * Math.PI * 2 + Math.PI / SEG;
    return v3(Math.cos(a) * ring.r, Math.sin(a) * ring.r + 0.06, ring.z);
  };
  for (let r = 0; r < rings.length - 1; r++) {
    for (let k = 0; k < SEG; k++) {
      const a = ringPt(rings[r], k);
      const b = ringPt(rings[r], (k + 1) % SEG);
      const c = ringPt(rings[r + 1], (k + 1) % SEG);
      const d = ringPt(rings[r + 1], k);
      const midY = (a.y + b.y) / 2;
      let color = LIVERY.cream;
      if (midY < -0.16) color = LIVERY.belly;
      else if (Math.abs(midY) <= 0.16) color = LIVERY.red; // cheatline band
      add([a, b, c, d], color);
    }
  }

  // Canopy greenhouse.
  const cw = 0.34;
  const c0 = v3(-cw, 0.42, 0.05);
  const c1 = v3(cw, 0.42, 0.05);
  const c2 = v3(cw, 0.42, 1.35);
  const c3 = v3(-cw, 0.42, 1.35);
  const t0 = v3(-cw * 0.72, 0.78, 0.28);
  const t1 = v3(cw * 0.72, 0.78, 0.28);
  const t2 = v3(cw * 0.6, 0.74, 1.18);
  const t3 = v3(-cw * 0.6, 0.74, 1.18);
  add([t0, t1, t2, t3], LIVERY.glass); // roof glass
  add([c3, c2, t2, t3], LIVERY.glass); // windshield
  add([c0, t0, t3, c3], LIVERY.glass); // left
  add([c1, c2, t2, t1], LIVERY.glass); // right
  add([c0, c1, t1, t0], LIVERY.red); // rear frame

  // Main wing with dihedral and red tips.
  function wingPanel(x0, x1, y0, y1, zc, chord, thick, color) {
    const zf = zc + chord / 2;
    const zb = zc - chord / 2;
    const a = v3(x0, y0 + thick / 2, zf);
    const b = v3(x1, y1 + thick / 2, zf);
    const c = v3(x1, y1 + thick / 2, zb);
    const d = v3(x0, y0 + thick / 2, zb);
    const a2 = v3(x0, y0 - thick / 2, zf);
    const b2 = v3(x1, y1 - thick / 2, zf);
    const c2 = v3(x1, y1 - thick / 2, zb);
    const d2 = v3(x0, y0 - thick / 2, zb);
    add([a, b, c, d], color);
    add([a2, d2, c2, b2], mixColor(color, [0, 0, 0], 0.18));
    add([a, a2, b2, b], color);
    add([d, c, c2, d2], color);
    add([b, b2, c2, c], color);
  }
  wingPanel(-4.1, 4.1, 0.18, 0.18, 0.55, 1.55, 0.13, LIVERY.cream);
  wingPanel(4.1, 5.3, 0.18, 0.42, 0.55, 1.35, 0.11, LIVERY.red);
  wingPanel(-5.3, -4.1, 0.42, 0.18, 0.55, 1.35, 0.11, LIVERY.red);

  // Tailplane + fin.
  wingPanel(-1.5, 1.5, 0.22, 0.22, -3.25, 0.85, 0.08, LIVERY.cream);
  const fin = [
    v3(0.045, 0.2, -2.75),
    v3(0.045, 1.05, -3.35),
    v3(0.045, 1.02, -3.62),
    v3(0.045, 0.2, -3.62),
  ];
  const finL = fin.map((p) => v3(-p.x, p.y, p.z));
  add(fin, LIVERY.red);
  add(finL, LIVERY.red);
  add([fin[0], fin[1], finL[1], finL[0]], LIVERY.red);
  add([fin[1], fin[2], finL[2], finL[1]], LIVERY.cream);

  // Spinner.
  add(
    [v3(0.12, 0.06, 2.62), v3(-0.12, 0.06, 2.62), v3(0, 0.06, 2.95)],
    LIVERY.red
  );
  return faces;
}

const LOCAL_FACES = buildLocalMesh();

function toWorld(s, basis, p) {
  return vadd(
    s.pos,
    vadd(vadd(vscale(basis.right, p.x), vscale(basis.up, p.y)), vscale(basis.fwd, p.z))
  );
}

// World-space faces + lights for the renderer to project and depth-sort.
export function planeDrawables(s) {
  const basis = aircraftBasis(s);
  const faces = LOCAL_FACES.map((f) => {
    const pts = f.pts.map((p) => toWorld(s, basis, p));
    const normal = vnorm(vcross(vsub(pts[1], pts[0]), vsub(pts[2], pts[0])));
    return { pts, color: f.color, normal };
  });

  // Propeller: blur disc + two blade quads spinning with propAngle.
  const hub = toWorld(s, basis, v3(0, 0.06, 2.72));
  const discPts = [];
  for (let i = 0; i < 14; i++) {
    const a = (i / 14) * Math.PI * 2;
    discPts.push(
      vadd(hub, vadd(vscale(basis.right, Math.cos(a) * 1.08), vscale(basis.up, Math.sin(a) * 1.08)))
    );
  }
  faces.push({ pts: discPts, color: [30, 30, 34], normal: basis.fwd, alpha: 0.16, flat: true });
  for (let b = 0; b < 2; b++) {
    const a = s.propAngle + b * Math.PI;
    const dir = vadd(vscale(basis.right, Math.cos(a)), vscale(basis.up, Math.sin(a)));
    const tip = vadd(hub, vscale(dir, 1.04));
    const wdt = vscale(basis.fwd, 0.03);
    faces.push({
      pts: [vadd(hub, wdt), vadd(tip, wdt), vsub(tip, wdt), vsub(hub, wdt)],
      color: [24, 24, 26],
      normal: basis.right,
      alpha: 0.55,
      flat: true,
    });
  }

  // Landing gear: struts + wheels (retractable).
  if (s.gearDown) {
    const gear = [
      { x: 0, z: 1.55, top: -0.32 },
      { x: 1.05, z: 0.25, top: -0.3 },
      { x: -1.05, z: 0.25, top: -0.3 },
    ];
    for (const g of gear) {
      const top = toWorld(s, basis, v3(g.x, g.top, g.z));
      const bot = toWorld(s, basis, v3(g.x, -1.02, g.z));
      const side = vscale(basis.right, 0.06);
      faces.push({
        pts: [vadd(top, side), vsub(top, side), vsub(bot, side), vadd(bot, side)],
        color: [120, 124, 128],
        normal: basis.fwd,
        flat: true,
      });
      const wc = toWorld(s, basis, v3(g.x, -1.12, g.z));
      const wheel = [];
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        wheel.push(
          vadd(wc, vadd(vscale(basis.fwd, Math.cos(a) * 0.24), vscale(basis.up, Math.sin(a) * 0.24)))
        );
      }
      faces.push({ pts: wheel, color: LIVERY.tire, normal: basis.right, flat: true });
    }
  }

  const lights = [
    { pos: toWorld(s, basis, v3(-5.3, 0.42, 0.55)), color: [255, 60, 50], r: 0.14 },
    { pos: toWorld(s, basis, v3(5.3, 0.42, 0.55)), color: [70, 255, 120], r: 0.14 },
    { pos: toWorld(s, basis, v3(0, 0.15, -3.6)), color: [255, 250, 230], r: 0.1 },
  ];
  return { faces, lights };
}

// Cockpit interior: cowl, wing roots, canopy frame. Drawn in screen space
// after the 3D scene, before the instrument panel (hud.js).
export function drawCockpitInterior(ctx, w, h, palette) {
  const cx = w / 2;
  const horizonGlow = palette.name === 'dusk' ? 'rgba(255,150,90,0.10)' : 'rgba(255,255,255,0.05)';

  // Wing roots sweeping in from the lower corners.
  ctx.fillStyle = '#8c2f26';
  ctx.beginPath();
  ctx.moveTo(0, h * 0.98);
  ctx.lineTo(0, h * 0.78);
  ctx.lineTo(w * 0.3, h * 0.86);
  ctx.lineTo(w * 0.34, h);
  ctx.closePath();
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(w, h * 0.98);
  ctx.lineTo(w, h * 0.78);
  ctx.lineTo(w * 0.7, h * 0.86);
  ctx.lineTo(w * 0.66, h);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = horizonGlow;
  ctx.fillRect(0, h * 0.78, w * 0.3, 3);
  ctx.fillRect(w * 0.7, h * 0.78, w * 0.3, 3);

  // Engine cowl: a tapered nose the pilot looks over, with a spinning
  // prop arc at its tip, cooling intakes and a sunlit crown highlight.
  const grad = ctx.createLinearGradient(0, h * 0.6, 0, h);
  grad.addColorStop(0, '#b04434');
  grad.addColorStop(0.5, '#8c2f26');
  grad.addColorStop(1, '#571e17');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.moveTo(cx - w * 0.062, h * 0.672);
  ctx.quadraticCurveTo(cx - w * 0.045, h * 0.638, cx, h * 0.634);
  ctx.quadraticCurveTo(cx + w * 0.045, h * 0.638, cx + w * 0.062, h * 0.672);
  ctx.quadraticCurveTo(cx + w * 0.115, h * 0.82, cx + w * 0.175, h);
  ctx.lineTo(cx - w * 0.175, h);
  ctx.quadraticCurveTo(cx - w * 0.115, h * 0.82, cx - w * 0.062, h * 0.672);
  ctx.closePath();
  ctx.fill();
  // Crown highlight where the sun catches the metal.
  const crown = ctx.createLinearGradient(cx - w * 0.05, 0, cx + w * 0.05, 0);
  crown.addColorStop(0, 'rgba(255,220,190,0)');
  crown.addColorStop(0.5, 'rgba(255,220,190,0.35)');
  crown.addColorStop(1, 'rgba(255,220,190,0)');
  ctx.fillStyle = crown;
  ctx.beginPath();
  ctx.moveTo(cx - w * 0.045, h * 0.65);
  ctx.quadraticCurveTo(cx, h * 0.632, cx + w * 0.045, h * 0.65);
  ctx.lineTo(cx + w * 0.07, h * 0.86);
  ctx.lineTo(cx - w * 0.07, h * 0.86);
  ctx.closePath();
  ctx.fill();
  // Cream cheatline running back from the spinner.
  ctx.fillStyle = 'rgba(242,234,216,0.9)';
  ctx.beginPath();
  ctx.moveTo(cx - w * 0.009, h * 0.645);
  ctx.lineTo(cx + w * 0.009, h * 0.645);
  ctx.lineTo(cx + w * 0.024, h);
  ctx.lineTo(cx - w * 0.024, h);
  ctx.closePath();
  ctx.fill();
  // Cooling intakes either side of the spinner.
  ctx.fillStyle = 'rgba(18,18,20,0.8)';
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.ellipse(cx + side * w * 0.034, h * 0.668, w * 0.011, h * 0.0075, side * 0.25, 0, Math.PI * 2);
    ctx.fill();
  }
  // Propeller blur: a translucent arc sweeping the cowl tip.
  const propGrad = ctx.createRadialGradient(cx, h * 0.648, w * 0.01, cx, h * 0.648, w * 0.085);
  propGrad.addColorStop(0, 'rgba(30,30,34,0.5)');
  propGrad.addColorStop(0.75, 'rgba(30,30,34,0.22)');
  propGrad.addColorStop(1, 'rgba(30,30,34,0)');
  ctx.fillStyle = propGrad;
  ctx.beginPath();
  ctx.ellipse(cx, h * 0.648, w * 0.085, h * 0.02, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#2a2c30';
  ctx.beginPath();
  ctx.ellipse(cx, h * 0.646, w * 0.011, h * 0.008, 0, 0, Math.PI * 2);
  ctx.fill();

  // Canopy frame: pillars + header bar.
  ctx.fillStyle = '#23262b';
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(w * 0.055, 0);
  ctx.lineTo(w * 0.115, h * 0.72);
  ctx.lineTo(w * 0.045, h * 0.74);
  ctx.lineTo(0, h * 0.5);
  ctx.closePath();
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(w, 0);
  ctx.lineTo(w * 0.945, 0);
  ctx.lineTo(w * 0.885, h * 0.72);
  ctx.lineTo(w * 0.955, h * 0.74);
  ctx.lineTo(w, h * 0.5);
  ctx.closePath();
  ctx.fill();
  ctx.fillRect(0, 0, w, h * 0.045);
  ctx.fillStyle = 'rgba(255,255,255,0.10)';
  ctx.fillRect(0, h * 0.045, w, 2);
}
