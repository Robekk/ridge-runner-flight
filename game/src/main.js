// main.js — boot, fixed-step loop, mode state machine, and the wiring that
// turns input + physics + missions into events, sound and score.

import { PALETTES, PHYS } from './config.js';
import { buildTerrain } from './terrain.js';
import { createAircraft, stepFlight } from './flight-model.js';
import { Input } from './input.js';
import { createRun } from './missions.js';
import { Renderer } from './render.js';
import { drawHUD, drawPanel, drawBriefing, drawDebrief, drawPause, makeMinimap } from './hud.js';
import { SoundEngine } from './audio.js';
import { parseShot, stageShot } from './shots.js';

const canvas = document.getElementById('game');
const shot = parseShot(window.location.search);
const seed = shot ? shot.seed : 20261219;

const terrain = buildTerrain(seed);
const renderer = new Renderer(canvas, terrain);
const input = new Input(window);
const sound = new SoundEngine();

const game = {
  terrain,
  state: createAircraft(),
  run: null,
  view: 'chase',
  palette: PALETTES.morning,
  mode: 'briefing', // briefing | flying | paused | debrief
  selectedMission: 'rings',
  message: null,
  servicing: false,
  snapCamera: true,
  frozen: false,
  minimap: makeMinimap(terrain),
};
window.__game = game;
// Play-test hooks (used by the headless harness; harmless in the browser).
game.startMission = (index) => {
  const ids = ['rings', 'landing', 'fuel', 'drop', 'free'];
  startMission(ids[index] || 'rings');
};
game.debugState = () => {
  const s = game.state;
  return {
    mode: game.mode,
    mission: game.run ? game.run.mission.id : null,
    pos: [Math.round(s.pos.x), Math.round(s.pos.y), Math.round(s.pos.z)],
    speed: Math.round(s.speed * 10) / 10,
    vy: Math.round(s.vy * 10) / 10,
    fuel: Math.round(s.fuel),
    damage: Math.round(s.damage),
    onGround: s.onGround,
    lift: Math.round((s.lift || 0) * 10) / 10,
    cratesAboard: game.run ? game.run.cratesAboard : null,
  };
};

// Adaptive render scale: trade pixels for frame rate on slow rasterisers.
// Screenshot mode always renders at full scale (renderScale stays 1 there).
let renderScale = shot ? 1 : Math.min(window.devicePixelRatio || 1, 1.25);
function resize() {
  renderer.resize(
    Math.round(window.innerWidth * renderScale),
    Math.round(window.innerHeight * renderScale)
  );
  canvas.style.width = `${window.innerWidth}px`;
  canvas.style.height = `${window.innerHeight}px`;
}
window.addEventListener('resize', resize);
resize();

function showMessage(text, color = '#eef4fa', ms = 2200) {
  game.message = { text, color, until: performance.now() + ms };
}

function startMission(id) {
  game.run = createRun(id, terrain);
  game.run.setup(game.state);
  game.view = 'chase';
  game.mode = 'flying';
  game.snapCamera = true;
  game.message = null;
  showMessage(game.run.mission.name.toUpperCase(), '#ffb030', 1800);
  sound.ensure();
  sound.click();
}

function toBriefing() {
  game.mode = 'briefing';
  game.run = createRun(game.selectedMission, terrain);
  game.run.setup(game.state);
  game.view = 'chase';
  game.snapCamera = true;
}

const env = {
  heightAt: (x, z) => terrain.heightAt(x, z),
  stripAt: (x, z) => terrain.stripAt(x, z),
  wind: PHYS.wind,
};

function handleFlightEvents(events) {
  for (const e of events) {
    if (e.type === 'touchdown') {
      sound.squeak();
      renderer.dust(game.state.pos, e.quality === 'gentle' ? 8 : 16);
      showMessage(
        e.quality === 'gentle' ? 'GREASED IT' : e.quality === 'rough' ? 'ROUGH ARRIVAL' : 'HARD LANDING',
        e.quality === 'gentle' ? '#5ae08c' : '#ffb030'
      );
    } else if (e.type === 'bounce') {
      sound.thud(0.7);
      showMessage('BOUNCED — GO AROUND OR SETTLE', '#ffb030');
    } else if (e.type === 'crash') {
      sound.thud(1.4);
      renderer.dust(game.state.pos, 30);
    } else if (e.type === 'scrape') {
      sound.scrape();
    } else if (e.type === 'fuelEmpty') {
      showMessage('FUEL EXHAUSTED — GLIDE', '#ff5040', 3000);
    } else if (e.type === 'liftoff') {
      showMessage('AIRBORNE', '#eef4fa', 1200);
    }
  }
}

function handleMissionEvents(events) {
  for (const e of events) {
    if (e.type === 'ring') {
      sound.chime();
      renderer.burst(e.pos, [255, 190, 80], 22, 16);
      showMessage(`GATE ${e.index + 1}/8 · +${e.bonus} CENTRE`, '#ffb030', 1600);
    } else if (e.type === 'ringMiss') {
      showMessage('MISSED THE GATE — CIRCLE BACK', '#ff5040', 1800);
    } else if (e.type === 'crateLanded') {
      if (e.points > 0) {
        sound.chime();
        renderer.burst(e.crate.pos, [120, 230, 160], 18, 10);
        showMessage(`${e.camp.toUpperCase()} · ${e.label} · ${Math.round(e.dist)} M · +${e.points}`, '#5ae08c', 2600);
      } else {
        sound.thud(0.4);
        showMessage(`CRATE DOWN — ${e.label}`, '#ffb030', 2200);
      }
    } else if (e.type === 'cratesReloaded') {
      showMessage('CRATES RELOADED', '#eef4fa', 1400);
    } else if (e.type === 'missionEnd') {
      game.mode = 'debrief';
      sound.click();
    }
  }
}

function step(dt) {
  const inp = input.poll(dt);
  const p = inp.pressed;

  if (p.has('KeyM')) {
    sound.ensure();
    sound.setMuted(!sound.muted);
    showMessage(sound.muted ? 'SOUND OFF' : 'SOUND ON', '#eef4fa', 1000);
  }

  if (game.mode === 'briefing') {
    if (p.has('Digit1')) game.selectedMission = 'rings';
    if (p.has('Digit2')) game.selectedMission = 'landing';
    if (p.has('Digit3')) game.selectedMission = 'fuel';
    if (p.has('Digit4')) game.selectedMission = 'drop';
    if (p.has('Digit0')) game.selectedMission = 'free';
    if (p.size) {
      game.run = createRun(game.selectedMission, terrain);
      game.run.setup(game.state);
      sound.ensure();
      sound.click();
    }
    if (p.has('Enter')) startMission(game.selectedMission);
    return;
  }

  if (game.mode === 'debrief') {
    if (p.has('KeyR')) startMission(game.run.mission.id);
    if (p.has('Enter') || p.has('Escape')) toBriefing();
    return;
  }

  if (p.has('KeyP') || (p.has('Escape') && game.mode === 'flying')) {
    game.mode = game.mode === 'paused' ? 'flying' : 'paused';
    sound.ensure();
    sound.click();
    return;
  }
  if (game.mode === 'paused') {
    if (p.has('Enter')) toBriefing();
    if (p.has('KeyR')) startMission(game.run.mission.id);
    return;
  }

  // flying
  if (p.has('KeyC')) {
    game.view = game.view === 'chase' ? 'cockpit' : 'chase';
    game.snapCamera = true;
    sound.click();
  }
  if (p.has('KeyG') && !game.state.onGround) {
    game.state.gearDown = !game.state.gearDown;
    showMessage(game.state.gearDown ? 'GEAR DOWN' : 'GEAR UP', '#eef4fa', 1100);
    sound.click();
  }
  if (p.has('KeyR')) {
    startMission(game.run.mission.id);
    return;
  }
  if ((p.has('KeyX') || p.has('MouseDrop')) && game.run.dropCrate) {
    const crate = game.run.dropCrate(game.state);
    if (crate) {
      sound.click();
      showMessage(`CRATE AWAY · ${game.run.cratesAboard} ABOARD`, '#ffd9a0', 1400);
    } else if (game.run.mission.id === 'drop') {
      showMessage(game.state.onGround ? 'AIRBORNE FIRST' : 'NO CRATES ABOARD', '#ff5040', 1400);
    }
  }

  const flightEvents = stepFlight(game.state, inp, dt, env);

  // Refuel + repair: stopped on the home strip.
  const s = game.state;
  game.servicing =
    s.onGround && s.speed < 1.5 && s.groundStrip && s.groundStrip.name === 'Ridge Home' && !s.crashed;
  if (game.servicing) {
    s.fuel = Math.min(100, s.fuel + 5 * dt);
    s.damage = Math.max(0, s.damage - 2.2 * dt);
  }

  handleFlightEvents(flightEvents);
  const missionEvents = game.run.update(s, dt, flightEvents);
  handleMissionEvents(missionEvents);
  sound.update(dt, s);
}

function render(dt) {
  renderer.render(game, dt);
  const ctx = renderer.ctx;
  if (game.mode === 'briefing') {
    drawBriefing(ctx, game);
    return;
  }
  drawHUD(ctx, game, (p) => renderer.projectPoint(p));
  if (game.view === 'cockpit') drawPanel(ctx, game);
  if (game.mode === 'paused') drawPause(ctx, game);
  if (game.mode === 'debrief') drawDebrief(ctx, game);
}

// Boot state: parked at Ridge Home behind the mission board.
toBriefing();

if (shot) {
  stageShot(game, shot.shot);
  let frames = 0;
  const shotLoop = () => {
    render(1 / 60);
    frames++;
    if (frames >= 3) {
      window.__shotReady = true;
      return;
    }
    requestAnimationFrame(shotLoop);
  };
  requestAnimationFrame(shotLoop);
} else {
  const STEP = 1 / 60;
  let acc = 0;
  let last = performance.now();
  let frameEma = 16;
  let frameCount = 0;
  const loop = (now) => {
    requestAnimationFrame(loop);
    let frame = (now - last) / 1000;
    last = now;
    if (frame > 0.25) frame = 0.25;
    acc += frame;
    while (acc >= STEP) {
      step(STEP);
      acc -= STEP;
    }
    render(Math.min(frame, 0.05) || STEP);
    // Every 30 frames, nudge the render scale toward a 60 fps budget.
    frameEma = frameEma * 0.95 + frame * 1000 * 0.05;
    if (++frameCount >= 30) {
      frameCount = 0;
      let next = renderScale;
      if (frameEma > 21) next = Math.max(0.42, renderScale * 0.8);
      else if (frameEma < 12) next = Math.min(1.25, renderScale * 1.1);
      if (Math.abs(next - renderScale) > 0.02) {
        renderScale = next;
        resize();
      }
    }
  };
  requestAnimationFrame(loop);
}

window.addEventListener('pointerdown', () => sound.ensure(), { once: true });
window.addEventListener('keydown', () => sound.ensure(), { once: true });
