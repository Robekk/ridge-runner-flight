// render.js — software-3D canvas renderer: own projection, near-plane
// clipping, painter-sorted polygons, sun shading + fog, chase & cockpit
// cameras, glowing rings, lit runways with PAPI, clouds and particles.

import { WORLD } from './config.js';
import {
  clamp, lerp, smoothstep, v3, vadd, vsub, vscale, vdot, vcross, vnorm, vlen,
  mixColor, rgbCss, dist2d,
} from './math.js';
import { aircraftBasis } from './flight-model.js';
import { planeDrawables, drawCockpitInterior } from './aircraft.js';
import { mulberry32 } from './random.js';

const NEAR = 0.9;

export class Renderer {
  constructor(canvas, terrain) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.terrain = terrain;
    this.w = 1280;
    this.h = 720;
    this.camPos = v3(0, 200, -4000);
    this.camBasis = null;
    this.focal = 800;
    this.particles = [];
    this.time = 0;

    // Deterministic clouds + stars from the terrain seed.
    const rand = mulberry32(terrain.seed * 7 + 13);
    this.clouds = [];
    for (let i = 0; i < 44; i++) {
      this.clouds.push({
        x: (rand() - 0.5) * 11000,
        y: 950 + rand() * 650,
        z: (rand() - 0.5) * 11000,
        scale: 260 + rand() * 420,
        puffs: 3 + ((rand() * 3) | 0),
      });
    }
    this.stars = [];
    for (let i = 0; i < 160; i++) {
      const a = rand() * Math.PI * 2;
      const e = 0.12 + rand() * 1.2;
      this.stars.push(v3(Math.cos(a) * Math.cos(e), Math.sin(e), Math.sin(a) * Math.cos(e)));
    }
  }

  resize(w, h) {
    this.w = w;
    this.h = h;
    this.canvas.width = w;
    this.canvas.height = h;
    this.focal = (w / 2) / Math.tan((75 * Math.PI) / 360);
  }

  // --- camera plumbing ---
  setCamera(eye, target, upHint) {
    const fwd = vnorm(vsub(target, eye));
    let right = vcross(upHint, fwd);
    if (vlen(right) < 1e-4) right = v3(1, 0, 0);
    right = vnorm(right);
    const up = vnorm(vcross(fwd, right));
    this.camPos = eye;
    this.camBasis = { fwd, right, up };
  }

  toCam(p) {
    const d = vsub(p, this.camPos);
    return {
      x: vdot(d, this.camBasis.right),
      y: vdot(d, this.camBasis.up),
      z: vdot(d, this.camBasis.fwd),
    };
  }

  projectCam(c) {
    return {
      x: this.w / 2 + (c.x / c.z) * this.focal,
      y: this.h / 2 - (c.y / c.z) * this.focal,
      depth: c.z,
    };
  }

  // Public: project a world point (HUD markers). Returns null-ish flags.
  projectPoint(p) {
    if (!this.camBasis) return { x: 0, y: 0, depth: -1, behind: true };
    const c = this.toCam(p);
    if (c.z <= NEAR) return { x: this.w / 2, y: this.h / 2, depth: c.z, behind: true };
    const s = this.projectCam(c);
    return { x: s.x, y: s.y, depth: c.z, behind: false };
  }

  // Clip a camera-space polygon against the near plane, then project.
  clipProject(camPts) {
    const out = [];
    for (let i = 0; i < camPts.length; i++) {
      const a = camPts[i];
      const b = camPts[(i + 1) % camPts.length];
      const aIn = a.z >= NEAR;
      const bIn = b.z >= NEAR;
      if (aIn) out.push(a);
      if (aIn !== bIn) {
        const t = (NEAR - a.z) / (b.z - a.z);
        out.push({ x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t), z: NEAR });
      }
    }
    if (out.length < 3) return null;
    return out.map((c) => this.projectCam(c));
  }

  // --- particles ---
  burst(pos, color, n = 16, speed = 14) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const e = (Math.random() - 0.5) * 1.6;
      this.particles.push({
        pos: v3(pos.x, pos.y, pos.z),
        vel: v3(Math.cos(a) * speed * Math.cos(e), Math.sin(e) * speed, Math.sin(a) * speed * Math.cos(e)),
        life: 0.9,
        maxLife: 0.9,
        color,
        size: 1.6,
        grow: 0,
        alpha: 0.9,
      });
    }
  }

  dust(pos, n = 10) {
    for (let i = 0; i < n; i++) {
      this.particles.push({
        pos: v3(pos.x + (Math.random() - 0.5) * 4, pos.y + 0.4, pos.z + (Math.random() - 0.5) * 4),
        vel: v3((Math.random() - 0.5) * 7, 1.5 + Math.random() * 2, (Math.random() - 0.5) * 7),
        life: 1.4,
        maxLife: 1.4,
        color: [196, 178, 142],
        size: 2.2,
        grow: 5,
        alpha: 0.5,
      });
    }
  }

  stepParticles(dt, s) {
    if (s.damage > 42 && !s.onGround && Math.random() < 0.7) {
      this.particles.push({
        pos: v3(s.pos.x, s.pos.y, s.pos.z),
        vel: v3((Math.random() - 0.5) * 2, 2.2, (Math.random() - 0.5) * 2),
        life: 1.6,
        maxLife: 1.6,
        color: [70, 66, 64],
        size: 1.4,
        grow: 4,
        alpha: 0.55,
      });
    }
    for (const p of this.particles) {
      p.life -= dt;
      p.pos = vadd(p.pos, vscale(p.vel, dt));
      p.size += p.grow * dt;
    }
    this.particles = this.particles.filter((p) => p.life > 0);
  }

  // --- shading ---
  shade(base, normal, palette, depth) {
    const sun = vnorm(palette.sunDir);
    const diff = Math.max(0, vdot(normal, sun));
    let f = palette.ambient + palette.diffuse * diff;
    let c = [
      clamp(base[0] * f * palette.tint[0], 0, 255),
      clamp(base[1] * f * palette.tint[1], 0, 255),
      clamp(base[2] * f * palette.tint[2], 0, 255),
    ];
    const fogT = smoothstep(palette.fogNear, palette.fogFar, depth);
    if (fogT > 0) c = mixColor(c, palette.fog, fogT);
    return c;
  }

  // --- main render ---
  render(game, dt) {
    const { ctx, w, h } = this;
    const s = game.state;
    const palette = game.palette;
    this.time += dt;
    this.stepParticles(dt, s);

    // Camera selection.
    const basis = aircraftBasis(s);
    if (game.mode === 'briefing') {
      const a = this.time * 0.14;
      const eye = v3(s.pos.x + Math.sin(a) * 17, s.pos.y + 4.5, s.pos.z + Math.cos(a) * 17);
      this.setCamera(eye, vadd(s.pos, v3(0, 1, 0)), v3(0, 1, 0));
      this.camPosSmooth = eye;
    } else if (game.view === 'cockpit') {
      const eye = vadd(s.pos, vadd(vscale(basis.up, 1.18), vscale(basis.fwd, 0.35)));
      const target = vadd(eye, vadd(basis.fwd, vscale(basis.up, -0.045)));
      this.setCamera(eye, target, basis.up);
      this.camPosSmooth = eye;
    } else {
      // Chase: damped roll so the horizon never fights the pilot.
      const damped = { heading: s.heading, pitch: s.pitch * 0.82, roll: s.roll * 0.5 };
      const db = aircraftBasis(damped);
      const desired = vadd(s.pos, vadd(vscale(db.fwd, -11.5), vscale(db.up, 3.4)));
      if (!this.camPosSmooth || game.snapCamera) this.camPosSmooth = desired;
      const k = 1 - Math.exp(-dt * 5.2);
      this.camPosSmooth = vadd(this.camPosSmooth, vscale(vsub(desired, this.camPosSmooth), k));
      // Never let the chase camera dip under the terrain.
      const minY = this.terrain.heightAt(this.camPosSmooth.x, this.camPosSmooth.z) + 1.6;
      if (this.camPosSmooth.y < minY) this.camPosSmooth.y = minY;
      const target = vadd(s.pos, vadd(vscale(db.fwd, 26), vscale(db.up, 1.2)));
      this.setCamera(this.camPosSmooth, target, db.up);
    }
    game.snapCamera = false;

    this.drawSky(palette);

    // Build the painter list.
    const items = [];
    this.addTerrain(items, palette);
    this.addRiver(items, palette);
    this.addRunways(items, palette, s);
    if (game.run && game.run.rings.length) this.addRings(items, game);
    if (game.run && game.run.camps && game.run.camps.length) this.addCamps(items, game, palette);
    if (game.run && game.run.crates && game.run.crates.length) this.addCrates(items, game, palette);
    this.addClouds(items, palette);
    if (game.view !== 'cockpit' || game.mode === 'briefing') this.addPlane(items, s, palette);
    this.addParticles(items);

    items.sort((a, b) => b.depth - a.depth);
    for (const it of items) it.draw(ctx);

    if (game.view === 'cockpit' && game.mode !== 'briefing') {
      drawCockpitInterior(ctx, w, h, palette);
    }
  }

  drawSky(palette) {
    const { ctx, w, h } = this;
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, rgbCss(palette.skyTop));
    grad.addColorStop(0.52, rgbCss(palette.skyMid));
    grad.addColorStop(0.78, rgbCss(palette.skyHorizon));
    grad.addColorStop(1, rgbCss(palette.fog));
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    // Sun disc + glow.
    const sunPos = vadd(this.camPos, vscale(vnorm(palette.sunDir), 8000));
    const sp = this.projectPoint(sunPos);
    if (!sp.behind) {
      const glow = ctx.createRadialGradient(sp.x, sp.y, 4, sp.x, sp.y, h * 0.34);
      glow.addColorStop(0, rgbCss(palette.sunColor, 0.85));
      glow.addColorStop(0.18, rgbCss(palette.sunColor, 0.32));
      glow.addColorStop(1, rgbCss(palette.sunColor, 0));
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = rgbCss(palette.sunColor);
      ctx.beginPath();
      ctx.arc(sp.x, sp.y, h * 0.028, 0, Math.PI * 2);
      ctx.fill();
    }

    if (palette.stars > 0) {
      ctx.fillStyle = 'rgba(255,255,255,0.75)';
      for (const st of this.stars) {
        const p = this.projectPoint(vadd(this.camPos, vscale(st, 8000)));
        if (!p.behind && p.x >= 0 && p.x < w && p.y >= 0 && p.y < h * 0.55) {
          ctx.fillRect(p.x, p.y, 1.6, 1.6);
        }
      }
    }
  }

  // Sutherland–Hodgman clip of a flat [x,y,x,y...] polygon against the
  // screen rect (with a margin). Canvas fills of huge offscreen polygons
  // are the classic software-rasteriser killer; clipping first keeps the
  // fill area honest.
  clipScreen(flat) {
    const M = 64;
    const minX = -M;
    const minY = -M;
    const maxX = this.w + M;
    const maxY = this.h + M;
    let poly = flat;
    const edges = [
      { inside: (x) => x >= minX, axis: 0, bound: minX },
      { inside: (x) => x <= maxX, axis: 0, bound: maxX },
      { inside: (y) => y >= minY, axis: 1, bound: minY },
      { inside: (y) => y <= maxY, axis: 1, bound: maxY },
    ];
    for (const e of edges) {
      if (poly.length < 6) return null;
      const out = [];
      const n = poly.length / 2;
      for (let i = 0; i < n; i++) {
        const cx = poly[i * 2];
        const cy = poly[i * 2 + 1];
        const px = poly[((i + n - 1) % n) * 2];
        const py = poly[((i + n - 1) % n) * 2 + 1];
        const cIn = e.inside(e.axis === 0 ? cx : cy);
        const pIn = e.inside(e.axis === 0 ? px : py);
        if (cIn !== pIn) {
          const t = (e.bound - (e.axis === 0 ? px : py)) / ((e.axis === 0 ? cx : cy) - (e.axis === 0 ? px : py));
          out.push(px + (cx - px) * t, py + (cy - py) * t);
        }
        if (cIn) out.push(cx, cy);
      }
      poly = out;
    }
    return poly.length >= 6 ? poly : null;
  }

  pushFlat(items, flat, fill, depth) {
    items.push({
      depth,
      draw: (ctx) => {
        ctx.beginPath();
        ctx.moveTo(flat[0], flat[1]);
        for (let i = 2; i < flat.length; i += 2) ctx.lineTo(flat[i], flat[i + 1]);
        ctx.closePath();
        ctx.fillStyle = fill;
        ctx.fill();
      },
    });
  }

  pushPoly(items, worldPts, fill, depth, stroke = null) {
    const camPts = worldPts.map((p) => this.toCam(p));
    const screen = this.clipProject(camPts);
    if (!screen) return;
    const flat = new Array(screen.length * 2);
    for (let i = 0; i < screen.length; i++) {
      flat[i * 2] = screen[i].x;
      flat[i * 2 + 1] = screen[i].y;
    }
    const clipped = this.clipScreen(flat);
    if (!clipped) return;
    if (stroke) {
      items.push({
        depth,
        draw: (ctx) => {
          ctx.beginPath();
          ctx.moveTo(clipped[0], clipped[1]);
          for (let i = 2; i < clipped.length; i += 2) ctx.lineTo(clipped[i], clipped[i + 1]);
          ctx.closePath();
          ctx.fillStyle = fill;
          ctx.fill();
          ctx.strokeStyle = stroke;
          ctx.lineWidth = 1;
          ctx.stroke();
        },
      });
    } else {
      this.pushFlat(items, clipped, fill, depth);
    }
  }

  // Terrain fill cache: a quad's shaded colour only depends on the
  // palette and its fog band, so quantise fog to 24 steps and reuse the
  // CSS string instead of re-shading thousands of quads every frame.
  terrainFill(q, palette, depth) {
    const fogStep = Math.round(smoothstep(palette.fogNear, palette.fogFar, Math.max(depth, 0)) * 24);
    if (q._fillPalette !== palette.name) {
      q._fillPalette = palette.name;
      q._fillCache = new Array(25).fill(null);
    }
    let fill = q._fillCache[fogStep];
    if (!fill) {
      const fogDepth = palette.fogNear + (fogStep / 24) * (palette.fogFar - palette.fogNear);
      fill = rgbCss(this.shade(q.color, q.normal, palette, fogDepth));
      q._fillCache[fogStep] = fill;
    }
    return fill;
  }

  // Three LOD bands by depth: fine quads near the camera, stride-2 in the
  // midfield, stride-4 to the horizon. Inline camera transform + frustum
  // culling before any allocation keeps the polygon count in the hundreds.
  addTerrain(items, palette) {
    this.addTerrainBand(items, palette, this.terrain.quads, -260, 950);
    this.addTerrainBand(items, palette, this.terrain.quads2, 950, 2500);
    this.addTerrainBand(items, palette, this.terrain.quads4, 2500, WORLD.viewDist);
  }

  addTerrainBand(items, palette, quads, depthMin, depthMax) {
    const cam = this.camPos;
    const { fwd, right, up } = this.camBasis;
    const hw = this.w / 2;
    const hh = this.h / 2;
    const focal = this.focal;
    const W = this.w;
    const H = this.h;
    const viewDist2 = WORLD.viewDist * WORLD.viewDist;
    for (const q of quads) {
      const cdx = q.center.x - cam.x;
      const cdy = q.center.y - cam.y;
      const cdz = q.center.z - cam.z;
      if (cdx * cdx + cdz * cdz > viewDist2) continue;
      const depth = cdx * fwd.x + cdy * fwd.y + cdz * fwd.z;
      if (depth < depthMin || depth >= depthMax) continue;

      const camPts = new Array(4);
      let allFront = true;
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      for (let i = 0; i < 4; i++) {
        const p = q.pts[i];
        const dx = p.x - cam.x;
        const dy = p.y - cam.y;
        const dz = p.z - cam.z;
        const cx = dx * right.x + dy * right.y + dz * right.z;
        const cy = dx * up.x + dy * up.y + dz * up.z;
        const cz = dx * fwd.x + dy * fwd.y + dz * fwd.z;
        camPts[i] = { x: cx, y: cy, z: cz };
        if (cz < NEAR) {
          allFront = false;
        } else {
          const sx = hw + (cx / cz) * focal;
          const sy = hh - (cy / cz) * focal;
          if (sx < minX) minX = sx;
          if (sx > maxX) maxX = sx;
          if (sy < minY) minY = sy;
          if (sy > maxY) maxY = sy;
        }
      }
      const fill = this.terrainFill(q, palette, depth);
      if (allFront) {
        if (maxX < -60 || minX > W + 60 || maxY < -60 || minY > H + 60) continue;
        if (maxX - minX < 1.6 && maxY - minY < 1.6) continue; // subpixel: fog covers it
        const flat = new Array(8);
        for (let i = 0; i < 4; i++) {
          const c = camPts[i];
          flat[i * 2] = hw + (c.x / c.z) * focal;
          flat[i * 2 + 1] = hh - (c.y / c.z) * focal;
        }
        const pts = minX >= -48 && maxX <= W + 48 && minY >= -48 && maxY <= H + 48 ? flat : this.clipScreen(flat);
        if (pts) this.pushFlat(items, pts, fill, depth);
      } else {
        const screen = this.clipProject(camPts);
        if (!screen) continue;
        const flat = new Array(screen.length * 2);
        for (let i = 0; i < screen.length; i++) {
          flat[i * 2] = screen[i].x;
          flat[i * 2 + 1] = screen[i].y;
        }
        const pts = this.clipScreen(flat);
        if (pts) this.pushFlat(items, pts, fill, depth);
      }
    }
  }

  addRiver(items, palette) {
    const pts = this.terrain.river;
    const cam = this.camPos;
    const halfW = 17;
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      if (dist2d(a.x, a.z, cam.x, cam.z) > WORLD.viewDist) continue;
      const depth = vdot(vsub(v3(a.x, a.y, a.z), cam), this.camBasis.fwd);
      if (depth < -100) continue;
      const sparkle = 0.92 + 0.14 * Math.sin(this.time * 1.7 + i * 1.3);
      const col = palette.water.map((c) => clamp(c * sparkle, 0, 255));
      const fogT = smoothstep(palette.fogNear, palette.fogFar, Math.max(depth, 0));
      const fill = rgbCss(mixColor(col, palette.fog, fogT));
      this.pushPoly(
        items,
        [
          v3(a.x - halfW, a.y, a.z),
          v3(a.x + halfW, a.y, a.z),
          v3(b.x + halfW, b.y, b.z),
          v3(b.x - halfW, b.y, b.z),
        ],
        fill,
        depth
      );
    }
  }

  addRunways(items, palette, s) {
    const cam = this.camPos;
    for (const key of ['home', 'far']) {
      const strip = this.terrain.strips[key];
      if (dist2d(strip.cx, strip.cz, cam.x, cam.z) > WORLD.viewDist + 1200) continue;
      const y = strip.elev + 0.06;
      const hw = strip.width / 2;
      const depthAt = (x, z) => vdot(vsub(v3(x, y, z), cam), this.camBasis.fwd);
      const depth = depthAt(strip.cx, strip.cz);
      if (depth < -400) continue;

      // Gravel apron under the asphalt, so the strip sits on its bench.
      const gravel = rgbCss(this.shade([148, 138, 116], v3(0, 1, 0), palette, Math.max(depth, 0)));
      this.pushPoly(
        items,
        [
          v3(strip.cx - hw * 3.4, y - 0.03, strip.southZ - 26),
          v3(strip.cx + hw * 3.4, y - 0.03, strip.southZ - 26),
          v3(strip.cx + hw * 3.4, y - 0.03, strip.northZ + 26),
          v3(strip.cx - hw * 3.4, y - 0.03, strip.northZ + 26),
        ],
        gravel,
        depth + 0.2
      );

      const asphalt = rgbCss(this.shade([52, 54, 58], v3(0, 1, 0), palette, Math.max(depth, 0)));
      this.pushPoly(
        items,
        [
          v3(strip.cx - hw, y, strip.southZ),
          v3(strip.cx + hw, y, strip.southZ),
          v3(strip.cx + hw, y, strip.northZ),
          v3(strip.cx - hw, y, strip.northZ),
        ],
        asphalt,
        depth
      );

      const paint = rgbCss(this.shade([238, 240, 242], v3(0, 1, 0), palette, Math.max(depth, 0)));
      // Threshold piano keys (south end).
      for (let i = 0; i < 6; i++) {
        const x0 = strip.cx - hw + 2.2 + i * ((strip.width - 4.4) / 6);
        const wdt = (strip.width - 4.4) / 6 - 1.1;
        this.pushPoly(
          items,
          [
            v3(x0, y + 0.06, strip.southZ + 4),
            v3(x0 + wdt, y + 0.06, strip.southZ + 4),
            v3(x0 + wdt, y + 0.06, strip.southZ + 30),
            v3(x0, y + 0.06, strip.southZ + 30),
          ],
          paint,
          depthAt(x0, strip.southZ + 17)
        );
      }
      // Centreline dashes.
      for (let z = strip.southZ + 48; z < strip.northZ - 20; z += 44) {
        this.pushPoly(
          items,
          [
            v3(strip.cx - 0.5, y + 0.06, z),
            v3(strip.cx + 0.5, y + 0.06, z),
            v3(strip.cx + 0.5, y + 0.06, z + 22),
            v3(strip.cx - 0.5, y + 0.06, z + 22),
          ],
          paint,
          depthAt(strip.cx, z + 11)
        );
      }
      // Edge lines.
      for (const side of [-1, 1]) {
        const x = strip.cx + side * (hw - 0.8);
        this.pushPoly(
          items,
          [
            v3(x - 0.35, y + 0.06, strip.southZ),
            v3(x + 0.35, y + 0.06, strip.southZ),
            v3(x + 0.35, y + 0.06, strip.northZ),
            v3(x - 0.35, y + 0.06, strip.northZ),
          ],
          paint,
          depth
        );
      }

      // Stop box (North Bench): glowing outline the landing mission aims for.
      if (strip.stopZone) {
        const z0 = strip.southZ + strip.stopZone.from;
        const z1 = strip.southZ + strip.stopZone.to;
        const pulse = 0.65 + 0.35 * Math.sin(this.time * 2.4);
        const boxFill = `rgba(80,220,255,${0.16 * pulse + 0.08})`;
        this.pushPoly(
          items,
          [
            v3(strip.cx - hw + 1.5, y + 0.1, z0),
            v3(strip.cx + hw - 1.5, y + 0.1, z0),
            v3(strip.cx + hw - 1.5, y + 0.1, z1),
            v3(strip.cx - hw + 1.5, y + 0.1, z1),
          ],
          boxFill,
          depthAt(strip.cx, (z0 + z1) / 2)
        );
      }

      // Edge + threshold lights, drawn as glow dots.
      const glow = palette.lightGlow;
      const lights = [];
      for (let z = strip.southZ; z <= strip.northZ; z += 58) {
        lights.push({ x: strip.cx - hw - 2.2, z, color: [255, 214, 140] });
        lights.push({ x: strip.cx + hw + 2.2, z, color: [255, 214, 140] });
      }
      for (let i = 0; i < 5; i++) {
        lights.push({ x: strip.cx - hw + (i * strip.width) / 4, z: strip.southZ - 1.5, color: [90, 255, 140] });
        lights.push({ x: strip.cx - hw + (i * strip.width) / 4, z: strip.northZ + 1.5, color: [255, 80, 70] });
      }
      for (const L of lights) {
        const p = this.projectPoint(v3(L.x, y + 0.7, L.z));
        if (p.behind) continue;
        const r = clamp((this.focal * 0.55) / p.depth, 1.1, 6);
        items.push({
          depth: p.depth - 0.5,
          draw: (ctx) => {
            const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, r * (2.6 + glow * 2.4));
            g.addColorStop(0, rgbCss(L.color, 0.95));
            g.addColorStop(0.35, rgbCss(L.color, 0.35 * glow + 0.12));
            g.addColorStop(1, rgbCss(L.color, 0));
            ctx.fillStyle = g;
            ctx.beginPath();
            ctx.arc(p.x, p.y, r * (2.6 + glow * 2.4), 0, Math.PI * 2);
            ctx.fill();
            ctx.fillStyle = rgbCss(L.color);
            ctx.beginPath();
            ctx.arc(p.x, p.y, r * 0.55, 0, Math.PI * 2);
            ctx.fill();
          },
        });
      }

      // PAPI glidepath lights beside the south threshold.
      const distToThr = Math.max(1, strip.southZ - s.pos.z);
      const altAbove = s.pos.y - strip.elev;
      const glide = Math.atan2(altAbove, distToThr) * 57.2958;
      let whites = 2;
      if (glide > 3.9) whites = 4;
      else if (glide > 3.35) whites = 3;
      else if (glide < 2.1) whites = 0;
      else if (glide < 2.65) whites = 1;
      for (let i = 0; i < 4; i++) {
        const x = strip.cx - hw - 7 - i * 3.4;
        const color = i < whites ? [255, 246, 220] : [255, 60, 50];
        const p = this.projectPoint(v3(x, y + 0.8, strip.southZ + 26));
        if (p.behind) continue;
        const r = clamp((this.focal * 0.5) / p.depth, 1.2, 5.5);
        items.push({
          depth: p.depth - 0.4,
          draw: (ctx) => {
            const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, r * 3.4);
            g.addColorStop(0, rgbCss(color, 0.95));
            g.addColorStop(1, rgbCss(color, 0));
            ctx.fillStyle = g;
            ctx.beginPath();
            ctx.arc(p.x, p.y, r * 3.4, 0, Math.PI * 2);
            ctx.fill();
          },
        });
      }
    }
  }

  addRings(items, game) {
    const run = game.run;
    const cam = this.camPos;
    for (const ring of run.rings) {
      const isNext = ring.index === run.nextRing && !run.complete;
      const depth = vdot(vsub(ring.pos, cam), this.camBasis.fwd);
      if (depth < -60 || dist2d(ring.pos.x, ring.pos.z, cam.x, cam.z) > WORLD.viewDist) continue;

      // Ring plane basis.
      const n = ring.normal;
      let u = vcross(n, v3(0, 1, 0));
      if (vlen(u) < 1e-3) u = v3(1, 0, 0);
      u = vnorm(u);
      const v = vnorm(vcross(n, u));

      let color;
      let alpha;
      if (ring.passed) {
        color = [90, 220, 140];
        alpha = 0.35;
      } else if (isNext) {
        color = [255, 176, 48];
        alpha = 0.95;
      } else {
        color = [255, 196, 110];
        alpha = 0.5;
      }
      const pulse = isNext ? 1 + 0.05 * Math.sin(this.time * 3.2) : 1;
      const R = ring.radius * pulse;
      const band = 2.6;
      const SEG = 22;
      for (let i = 0; i < SEG; i++) {
        const a0 = (i / SEG) * Math.PI * 2;
        const a1 = ((i + 1) / SEG) * Math.PI * 2;
        const p = (a, r) =>
          vadd(ring.pos, vadd(vscale(u, Math.cos(a) * r), vscale(v, Math.sin(a) * r)));
        const segDepth = vdot(vsub(p(a0, R), cam), this.camBasis.fwd);
        const fill = rgbCss(color, alpha);
        this.pushPoly(items, [p(a0, R - band), p(a0, R + band), p(a1, R + band), p(a1, R - band)], fill, segDepth);
        if (isNext) {
          const glowFill = rgbCss(color, 0.16 + 0.08 * Math.sin(this.time * 3.2));
          this.pushPoly(items, [p(a0, R - band * 2.6), p(a0, R + band * 2.6), p(a1, R + band * 2.6), p(a1, R - band * 2.6)], glowFill, segDepth + 0.3);
        }
      }

      // Light pillar so the next gate reads from far away.
      if (isNext) {
        const groundY = this.terrain.heightAt(ring.pos.x, ring.pos.z);
        const pillar = [
          v3(ring.pos.x - 3, groundY, ring.pos.z),
          v3(ring.pos.x + 3, groundY, ring.pos.z),
          v3(ring.pos.x + 3, ring.pos.y + ring.radius, ring.pos.z),
          v3(ring.pos.x - 3, ring.pos.y + ring.radius, ring.pos.z),
        ];
        this.pushPoly(items, pillar, rgbCss(color, 0.1), depth + 0.4);
      }
    }
  }

  // Riverside camps: tents, a target circle and a column of orange smoke
  // so the drop point reads from altitude. Delivered camps fly green smoke.
  addCamps(items, game, palette) {
    const cam = this.camPos;
    for (const camp of game.run.camps) {
      const depth = vdot(vsub(camp.pos, cam), this.camBasis.fwd);
      if (depth < -200 || depth > WORLD.viewDist + 1500) continue;
      const y = camp.pos.y + 0.15;

      // Target circle on the meadow.
      const SEG = 20;
      const ringPts = [];
      for (let i = 0; i <= SEG; i++) {
        const a = (i / SEG) * Math.PI * 2;
        ringPts.push(v3(camp.pos.x + Math.cos(a) * 26, y, camp.pos.z + Math.sin(a) * 26));
      }
      const circleCol = camp.delivered ? [90, 224, 140] : [255, 150, 60];
      for (let i = 0; i < SEG; i++) {
        this.pushPoly(
          items,
          [ringPts[i], ringPts[i + 1], v3(camp.pos.x, y, camp.pos.z)],
          rgbCss(circleCol, 0.14),
          depth + 0.2
        );
      }

      // Two ridge tents.
      for (const off of [-9, 8]) {
        const tx = camp.pos.x + off;
        const tz = camp.pos.z + (off < 0 ? 6 : -5);
        const ty = this.terrain.heightAt(tx, tz);
        const tentCol = rgbCss(this.shade([196, 120, 62], v3(0, 1, 0), palette, Math.max(depth, 0)));
        const darkCol = rgbCss(this.shade([140, 82, 42], v3(0, 1, 0), palette, Math.max(depth, 0)));
        this.pushPoly(items, [v3(tx - 3.4, ty, tz - 2.4), v3(tx + 3.4, ty, tz - 2.4), v3(tx, ty + 2.6, tz - 2.4)], darkCol, depth);
        this.pushPoly(items, [v3(tx - 3.4, ty, tz + 2.4), v3(tx, ty + 2.6, tz + 2.4), v3(tx + 3.4, ty, tz + 2.4)], darkCol, depth);
        this.pushPoly(items, [v3(tx - 3.4, ty, tz - 2.4), v3(tx, ty + 2.6, tz - 2.4), v3(tx, ty + 2.6, tz + 2.4), v3(tx - 3.4, ty, tz + 2.4)], tentCol, depth);
        this.pushPoly(items, [v3(tx + 3.4, ty, tz - 2.4), v3(tx + 3.4, ty, tz + 2.4), v3(tx, ty + 2.6, tz + 2.4), v3(tx, ty + 2.6, tz - 2.4)], tentCol, depth);
      }

      // Smoke column: stacked soft puffs drifting with the wind.
      const smokeCol = camp.delivered ? [120, 230, 160] : [255, 140, 50];
      for (let i = 0; i < 7; i++) {
        const rise = i * 9 + ((this.time * 6 + camp.index * 13) % 9);
        const px = camp.pos.x + rise * 0.16;
        const py = camp.pos.y + 3 + rise;
        const pz = camp.pos.z - rise * 0.5;
        const p = this.projectPoint(v3(px, py, pz));
        if (p.behind) continue;
        const r = clamp((this.focal * (5.2 + rise * 0.3)) / p.depth, 2.5, 120);
        const alpha = 0.62 * (1 - rise / 80);
        items.push({
          depth: p.depth - 0.4,
          draw: (ctx) => {
            const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, r);
            g.addColorStop(0, rgbCss(smokeCol, alpha));
            g.addColorStop(1, rgbCss(smokeCol, 0));
            ctx.fillStyle = g;
            ctx.beginPath();
            ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
            ctx.fill();
          },
        });
      }
    }
  }

  // Supply crates: a box under a striped parachute canopy once it opens.
  addCrates(items, game, palette) {
    const cam = this.camPos;
    for (const crate of game.run.crates) {
      const depth = vdot(vsub(crate.pos, cam), this.camBasis.fwd);
      if (depth < -60) continue;
      const p = crate.pos;
      const boxCol = rgbCss(this.shade([168, 128, 74], v3(0, 1, 0), palette, Math.max(depth, 0)));
      const lidCol = rgbCss(this.shade([120, 88, 48], v3(0, 1, 0), palette, Math.max(depth, 0)));
      const s = 0.55;
      this.pushPoly(items, [v3(p.x - s, p.y + s, p.z - s), v3(p.x + s, p.y + s, p.z - s), v3(p.x + s, p.y + s, p.z + s), v3(p.x - s, p.y + s, p.z + s)], lidCol, depth);
      this.pushPoly(items, [v3(p.x - s, p.y - s, p.z + s), v3(p.x + s, p.y - s, p.z + s), v3(p.x + s, p.y + s, p.z + s), v3(p.x - s, p.y + s, p.z + s)], boxCol, depth);
      this.pushPoly(items, [v3(p.x + s, p.y - s, p.z - s), v3(p.x + s, p.y - s, p.z + s), v3(p.x + s, p.y + s, p.z + s), v3(p.x + s, p.y + s, p.z - s)], boxCol, depth);
      if (!crate.landed && crate.age >= 0.7) {
        // Canopy: shallow cone of alternating panels + shroud lines.
        const cy = p.y + 3.1;
        const cr = 2.1;
        const SEG = 8;
        for (let i = 0; i < SEG; i++) {
          const a0 = (i / SEG) * Math.PI * 2;
          const a1 = ((i + 1) / SEG) * Math.PI * 2;
          const panel = i % 2 === 0 ? [240, 120, 50] : [242, 234, 216];
          this.pushPoly(
            items,
            [
              v3(p.x, cy + 0.7, p.z),
              v3(p.x + Math.cos(a0) * cr, cy, p.z + Math.sin(a0) * cr),
              v3(p.x + Math.cos(a1) * cr, cy, p.z + Math.sin(a1) * cr),
            ],
            rgbCss(this.shade(panel, v3(0, 1, 0), palette, Math.max(depth, 0))),
            depth - 0.2
          );
        }
        const top = this.projectPoint(v3(p.x, cy, p.z));
        const bot = this.projectPoint(v3(p.x, p.y + s, p.z));
        if (!top.behind && !bot.behind) {
          items.push({
            depth: depth - 0.25,
            draw: (ctx) => {
              ctx.strokeStyle = 'rgba(240,240,240,0.75)';
              ctx.lineWidth = 1;
              for (const dx of [-cr * 0.7, cr * 0.7]) {
                const edge = this.projectPoint(v3(p.x + dx, cy, p.z));
                if (edge.behind) continue;
                ctx.beginPath();
                ctx.moveTo(edge.x, edge.y);
                ctx.lineTo(bot.x, bot.y);
                ctx.stroke();
              }
            },
          });
        }
      }
    }
  }

  // Pre-rendered cloud sprites (one set per palette): layered gradient
  // puffs baked once into offscreen canvases, then blitted per frame —
  // hundreds of live gradients per frame would crawl on CPU canvas.
  cloudSprites(palette) {
    if (this._cloudSpritePalette === palette.name) return this._cloudSprites;
    this._cloudSpritePalette = palette.name;
    const col = palette.cloud;
    const shadeCol = mixColor(col, palette.skyMid, 0.45);
    const rand = mulberry32(4242);
    this._cloudSprites = [];
    for (let v = 0; v < 3; v++) {
      const cv = document.createElement('canvas');
      cv.width = 320;
      cv.height = 140;
      const g2 = cv.getContext('2d');
      const puffs = 4 + v;
      for (let pass = 0; pass < 2; pass++) {
        for (let i = 0; i < puffs; i++) {
          const px = 160 + (i - (puffs - 1) / 2) * 52 + (rand() - 0.5) * 14;
          const py = 74 + Math.sin(i * 2.3 + v) * 7 + (pass === 0 ? 9 : -5);
          const pr = 58 - Math.abs(i - (puffs - 1) / 2) * 6;
          const g = g2.createRadialGradient(px, py - pr * 0.25, pr * 0.1, px, py, pr);
          const base = pass === 0 ? shadeCol : col;
          g.addColorStop(0, rgbCss(base, pass === 0 ? 0.55 : 0.88));
          g.addColorStop(0.7, rgbCss(base, pass === 0 ? 0.35 : 0.52));
          g.addColorStop(1, rgbCss(base, 0));
          g2.fillStyle = g;
          g2.beginPath();
          g2.ellipse(px, py, pr, pr * 0.44, 0, 0, Math.PI * 2);
          g2.fill();
        }
      }
      this._cloudSprites.push(cv);
    }
    return this._cloudSprites;
  }

  addClouds(items, palette) {
    const cam = this.camPos;
    const sprites = this.cloudSprites(palette);
    for (const c of this.clouds) {
      const depth = vdot(vsub(v3(c.x, c.y, c.z), cam), this.camBasis.fwd);
      if (depth < 200) continue;
      const p = this.projectPoint(v3(c.x, c.y, c.z));
      if (p.behind) continue;
      const r = (this.focal * c.scale) / depth;
      if (r < 6 || p.x < -r * 2 || p.x > this.w + r * 2 || p.y < -r || p.y > this.h + r) continue;
      const fogT = smoothstep(palette.fogNear, palette.fogFar, depth);
      const alpha = 0.92 - fogT * 0.45;
      const sprite = sprites[Math.abs(Math.round(c.x)) % sprites.length];
      const wdt = r * 3.1;
      const hgt = wdt * (140 / 320);
      items.push({
        depth,
        draw: (ctx) => {
          ctx.globalAlpha = alpha;
          ctx.drawImage(sprite, p.x - wdt / 2, p.y - hgt / 2, wdt, hgt);
          ctx.globalAlpha = 1;
        },
      });
    }
  }

  addPlane(items, s, palette) {
    const cam = this.camPos;
    // Blob shadow on the terrain: sells altitude in stills and in motion.
    const gy = this.terrain.heightAt(s.pos.x, s.pos.z);
    const agl = s.pos.y - gy;
    if (agl < 420) {
      const sp = this.projectPoint(v3(s.pos.x, gy + 0.4, s.pos.z));
      if (!sp.behind) {
        const r = clamp((this.focal * (5.6 + agl * 0.012)) / sp.depth, 2, 90);
        const alpha = 0.34 * (1 - agl / 420);
        items.push({
          depth: sp.depth + 0.6,
          draw: (ctx) => {
            ctx.fillStyle = `rgba(8,12,10,${alpha})`;
            ctx.beginPath();
            ctx.ellipse(sp.x, sp.y, r, r * 0.42, 0, 0, Math.PI * 2);
            ctx.fill();
          },
        });
      }
    }
    const { faces, lights } = planeDrawables(s);
    for (const f of faces) {
      const centre = f.pts.reduce((acc, p) => vadd(acc, p), v3(0, 0, 0));
      const c = vscale(centre, 1 / f.pts.length);
      const depth = vdot(vsub(c, cam), this.camBasis.fwd);
      let fill;
      if (f.flat) {
        fill = rgbCss(f.color, f.alpha != null ? f.alpha : 1);
      } else {
        const sun = vnorm(palette.sunDir);
        const diff = Math.max(0, vdot(f.normal, sun));
        const fl = palette.ambient + palette.diffuse * diff;
        fill = rgbCss([
          clamp(f.color[0] * fl * palette.tint[0], 0, 255),
          clamp(f.color[1] * fl * palette.tint[1], 0, 255),
          clamp(f.color[2] * fl * palette.tint[2], 0, 255),
        ], f.alpha != null ? f.alpha : 1);
      }
      this.pushPoly(items, f.pts, fill, depth);
    }
    for (const L of lights) {
      const p = this.projectPoint(L.pos);
      if (p.behind) continue;
      const r = clamp((this.focal * L.r) / p.depth, 1, 4.5);
      const blink = Math.sin(this.time * 4.5) > -0.2 ? 1 : 0.25;
      items.push({
        depth: p.depth - 0.3,
        draw: (ctx) => {
          const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, r * 3);
          g.addColorStop(0, rgbCss(L.color, 0.9 * blink));
          g.addColorStop(1, rgbCss(L.color, 0));
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(p.x, p.y, r * 3, 0, Math.PI * 2);
          ctx.fill();
        },
      });
    }
  }

  addParticles(items) {
    for (const p of this.particles) {
      const sp = this.projectPoint(p.pos);
      if (sp.behind) continue;
      const r = clamp((this.focal * p.size) / sp.depth, 1, 40);
      const a = p.alpha * clamp(p.life / p.maxLife, 0, 1);
      items.push({
        depth: sp.depth - 0.2,
        draw: (ctx) => {
          ctx.fillStyle = rgbCss(p.color, a);
          ctx.beginPath();
          ctx.arc(sp.x, sp.y, r, 0, Math.PI * 2);
          ctx.fill();
        },
      });
    }
  }
}
