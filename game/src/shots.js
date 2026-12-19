// shots.js — deterministic screenshot staging. ?shot=cover|chase|landing|dusk
// &seed=N freezes the sim on a composed gameplay moment, paints a few frames,
// then sets window.__shotReady so the harness can capture it.

import { PALETTES } from './config.js';
import { createRun } from './missions.js';
import { valleyCenter } from './terrain.js';
import { v3 } from './math.js';

export function parseShot(search) {
  const q = new URLSearchParams(search || '');
  const shot = q.get('shot');
  if (!shot) return null;
  const seed = parseInt(q.get('seed') || '20261219', 10);
  return { shot, seed: Number.isFinite(seed) ? seed : 20261219 };
}

function baseState(game, opts) {
  const s = game.state;
  s.pos = v3(opts.x, opts.y, opts.z);
  s.heading = opts.heading || 0;
  s.pitch = opts.pitch != null ? opts.pitch : 0.03;
  s.roll = opts.roll || 0;
  s.speed = opts.speed || 55;
  s.vy = opts.vy != null ? opts.vy : 1.5;
  s.throttle = opts.throttle != null ? opts.throttle : 0.62;
  s.fuel = opts.fuel != null ? opts.fuel : 76;
  s.damage = 0;
  s.gearDown = !!opts.gearDown;
  s.onGround = false;
  s.crashed = false;
  s.stalled = false;
  s.propAngle = 0.7;
  s.agl = s.pos.y - game.terrain.heightAt(s.pos.x, s.pos.z);
  game.view = opts.view || 'cockpit';
  game.snapCamera = true;
}

export function stageShot(game, name) {
  const terrain = game.terrain;
  game.mode = 'flying';
  game.frozen = true;
  game.run = createRun('rings', terrain);
  const rings = game.run.rings;
  game.run.timerRunning = true;

  if (name === 'cover') {
    // Cockpit, golden morning: valley ahead, next gate centred, panel lit.
    game.palette = PALETTES.morning;
    const target = rings[2];
    game.run.nextRing = 2;
    rings[0].passed = true;
    rings[1].passed = true;
    game.run.timer = 74;
    const back = 500;
    baseState(game, {
      x: target.pos.x - target.normal.x * back,
      y: target.pos.y - 14,
      z: target.pos.z - target.normal.z * back,
      heading: Math.atan2(target.normal.x, target.normal.z),
      pitch: 0.045,
      roll: 0.1,
      speed: 57,
      vy: 2.2,
      throttle: 0.64,
      fuel: 78,
      view: 'cockpit',
    });
  } else if (name === 'chase') {
    // Chase: Valley Drop — banking away from a crate just released over
    // Ford Camp, canopy open, orange smoke and the river ahead.
    game.palette = PALETTES.morning;
    game.run = createRun('drop', terrain);
    game.run.timer = 96;
    game.run.timerRunning = true;
    game.run.camps[0].delivered = true;
    game.run.camps[0].bestDist = 31;
    game.run.camps[0].points = 210;
    game.run.cratesAboard = 2;
    game.run.dropsMade = 2;
    const camp = game.run.camps[1];
    // One crate already down by Pine Camp, one under canopy over Ford Camp.
    game.run.crates.push({
      pos: v3(game.run.camps[0].pos.x + 18, game.run.camps[0].pos.y + 0.4, game.run.camps[0].pos.z - 24),
      vel: v3(0, 0, 0), age: 40, landed: true, scored: true,
    });
    game.run.crates.push({
      pos: v3(camp.pos.x - 92, camp.pos.y + 54, camp.pos.z - 158),
      vel: v3(0.9, -4.5, -3.1), age: 2.4, landed: false, scored: false,
    });
    // Plane left of frame, camp + falling crate right of centre: the
    // heading sits ~16 degrees left of the camp bearing on purpose.
    baseState(game, {
      x: camp.pos.x - 150,
      y: camp.pos.y + 84,
      z: camp.pos.z - 265,
      heading: Math.atan2(150, 265) - 0.28,
      pitch: -0.05,
      roll: 0.64,
      speed: 50,
      vy: -0.6,
      throttle: 0.54,
      fuel: 71,
      view: 'chase',
    });
  } else if (name === 'landing') {
    // Short final to North Bench, 180 m out: threshold, PAPI and the stop
    // box fill the centre of the frame, touchdown imminent.
    game.palette = PALETTES.morning;
    game.run = createRun('landing', terrain);
    game.run.timer = 96;
    const far = terrain.strips.far;
    baseState(game, {
      x: far.cx + 9,
      y: far.elev + 19,
      z: far.southZ - 185,
      heading: 0.05,
      pitch: -0.045,
      roll: 0.13,
      speed: 33,
      vy: -1.9,
      throttle: 0.28,
      fuel: 41,
      gearDown: true,
      view: 'chase',
    });
    game.state.damage = 14; // an earlier scrape: consequences on the dial
  } else if (name === 'dusk') {
    // Same valley at dusk: cockpit, gate glowing, runway lights burning.
    game.palette = PALETTES.dusk;
    const target = rings[4];
    game.run.nextRing = 4;
    for (let i = 0; i < 4; i++) rings[i].passed = true;
    game.run.timer = 168;
    const back = 700;
    baseState(game, {
      x: target.pos.x - target.normal.x * back,
      y: target.pos.y - 8,
      z: target.pos.z - target.normal.z * back,
      heading: Math.atan2(target.normal.x, target.normal.z),
      pitch: 0.05,
      roll: -0.08,
      speed: 54,
      vy: 1.8,
      throttle: 0.6,
      fuel: 52,
      view: 'cockpit',
    });
  } else {
    game.palette = PALETTES.morning;
    const z = -1200;
    baseState(game, {
      x: valleyCenter(z),
      y: terrain.heightAt(valleyCenter(z), z) + 320,
      z,
      view: 'chase',
    });
  }
  game.run.prevPos = v3(game.state.pos.x, game.state.pos.y, game.state.pos.z);
}
