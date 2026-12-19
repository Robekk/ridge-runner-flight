// flight-model.js — arcade-true flight physics at a fixed 1/60 step.
// Throttle/pitch/roll discipline, coordinated turns, stall behaviour,
// fuel burn, damage, ground handling and landing judgement all live here.

import { PHYS } from './config.js';
import { clamp, lerp, v3, vcross, vnorm } from './math.js';

export function createAircraft() {
  return {
    pos: v3(0, 0, 0),
    heading: 0, // rad, 0 = north (+z), positive turns east
    pitch: 0,
    roll: 0,
    speed: 0, // m/s airspeed
    vy: 0, // m/s vertical speed
    throttle: 0,
    fuel: 100, // percent
    damage: 0, // percent; 100 = wrecked
    gearDown: true,
    onGround: true,
    crashed: false,
    stalled: false,
    propAngle: 0,
    touchdown: null, // {sink, onStrip, quality} of the latest touchdown
    groundStrip: null,
    agl: 0,
    lift: 0, // m/s of ridge lift under the wing right now (HUD + physics)
  };
}

// Orthonormal body basis from heading/pitch/roll.
export function aircraftBasis(s) {
  const ch = Math.cos(s.heading);
  const sh = Math.sin(s.heading);
  const cp = Math.cos(s.pitch);
  const sp = Math.sin(s.pitch);
  const fwd = v3(sh * cp, sp, ch * cp);
  const right0 = v3(ch, 0, -sh);
  const up0 = vnorm(vcross(fwd, right0));
  const cr = Math.cos(s.roll);
  const sr = Math.sin(s.roll);
  const right = v3(
    right0.x * cr - up0.x * sr,
    right0.y * cr - up0.y * sr,
    right0.z * cr - up0.z * sr
  );
  const up = v3(
    up0.x * cr + right0.x * sr,
    up0.y * cr + right0.y * sr,
    up0.z * cr + right0.z * sr
  );
  return { fwd, right, up };
}

function judgeTouchdown(s, sink, strip, slopeOk) {
  const rollDeg = Math.abs(s.roll) * 57.2958;
  const pitchDeg = s.pitch * 57.2958;
  if (sink > 7.5 || rollDeg > 42 || (pitchDeg < -14 && sink > 3.2) || s.speed > 78) {
    return { outcome: 'crash', damage: 100 };
  }
  if (rollDeg > 24 || pitchDeg < -11) {
    // Wingtip strike / nose-first arrival: survivable, expensive.
    return { outcome: 'hard', damage: 42 + sink * 4 };
  }
  if (strip) {
    if (!s.gearDown) {
      return sink > 4.5
        ? { outcome: 'crash', damage: 100 }
        : { outcome: 'hard', damage: 34 + sink * 5 };
    }
    if (sink <= 3.4 && rollDeg <= 11 && pitchDeg >= -3 && pitchDeg <= 12) {
      return { outcome: 'gentle', damage: 0 };
    }
    if (sink <= 6.2) return { outcome: 'hard', damage: (sink - 3) * 9 + rollDeg * 0.4 };
    return { outcome: 'crash', damage: 100 };
  }
  // Off-strip terrain: only a slow, flat arrival is survivable.
  if (sink <= 2.6 && rollDeg <= 9 && s.speed <= 42 && slopeOk) {
    return { outcome: 'rough', damage: 16 + sink * 3 };
  }
  if (sink <= 5.5 && rollDeg <= 14 && s.speed <= 55) {
    return { outcome: 'hard', damage: 38 + sink * 5 };
  }
  return { outcome: 'crash', damage: 100 };
}

// input: {pitch -1..1 (+ = pull up), roll -1..1 (+ = bank right),
//         throttleDelta, throttleSet|null, brake}
// env:   {heightAt(x,z), stripAt(x,z), wind:{x,z}}
// Returns a list of event objects for audio/missions/HUD.
export function stepFlight(s, input, dt, env) {
  const events = [];
  if (s.crashed) return events;

  const P = PHYS;
  const groundY = env.heightAt(s.pos.x, s.pos.z);
  s.agl = s.pos.y - groundY;

  // --- throttle ---
  if (input.throttleSet != null) s.throttle = clamp(input.throttleSet, 0, 1);
  s.throttle = clamp(s.throttle + (input.throttleDelta || 0), 0, 1);
  const engineOn = s.fuel > 0;
  const damageFactor = s.damage > 55 ? 0.55 : s.damage > 30 ? 0.8 : 1;
  const effThrottle = engineOn ? s.throttle * damageFactor : 0;

  // --- fuel burn: throttle discipline + climb + altitude all cost ---
  if (engineOn) {
    const climbCost = 1 + Math.max(0, s.vy) * 0.06;
    const altCost = 1 + Math.max(0, s.agl) / 9000;
    // Strongly superlinear in throttle: full power to the bench runs the
    // tanks dry, a lean cruise makes it with margin.
    const burn = (0.04 + 0.55 * Math.pow(s.throttle, 2.6)) * climbCost * altCost;
    s.fuel = Math.max(0, s.fuel - burn * dt);
    if (s.fuel === 0) events.push({ type: 'fuelEmpty' });
  }

  s.propAngle += (engineOn ? 6 + effThrottle * 46 : Math.max(0, 6 - s.speed * 0.05)) * dt;

  if (s.onGround) {
    // --- ground roll ---
    const strip = env.stripAt(s.pos.x, s.pos.z);
    s.groundStrip = strip;
    const friction = strip ? 0.55 : 2.4; // grass drags hard
    let accel = effThrottle * P.maxThrustAccel * 0.82 - friction;
    if (input.brake) accel -= 4.2;
    accel -= P.dragK * s.speed * s.speed * 0.6;
    s.speed = Math.max(0, s.speed + accel * dt);
    if (input.brake && s.speed < 0.4) s.speed = 0;

    // Rudder steering bites with speed.
    s.heading += input.roll * clamp(s.speed / 9, 0, 1) * 0.55 * dt;
    s.roll = lerp(s.roll, 0, Math.min(1, dt * 6));
    s.pitch = lerp(s.pitch, 0, Math.min(1, dt * 6));
    s.vy = 0;
    s.stalled = false;

    const hs = s.speed;
    s.pos.x += (Math.sin(s.heading) * hs + env.wind.x * 0.15) * dt;
    s.pos.z += (Math.cos(s.heading) * hs + env.wind.z * 0.15) * dt;
    s.pos.y = env.heightAt(s.pos.x, s.pos.z) + (s.gearDown ? P.gearHeight : P.bellyHeight);

    if (!s.gearDown && s.speed > 6) {
      s.damage = Math.min(100, s.damage + dt * 5);
      events.push({ type: 'scrape' });
    }

    // Liftoff: rotate only with flying speed.
    if (s.speed > P.stallSpeed * 1.1 && input.pitch > 0.18) {
      s.onGround = false;
      s.pitch = 0.12;
      s.vy = 1.2;
      s.touchdown = null;
      events.push({ type: 'liftoff' });
    }
    if (s.damage >= 100) {
      s.crashed = true;
      events.push({ type: 'crash' });
    }
    return events;
  }

  // --- airborne controls ---
  const authority = clamp(s.speed / 34, 0.25, 1) * (s.damage > 55 ? 0.7 : 1);
  s.pitch += input.pitch * P.pitchRate * authority * dt;
  s.roll += input.roll * P.rollRate * authority * dt;
  // Stick-free stability: roll eases back toward wings-level.
  if (Math.abs(input.roll) < 0.05) s.roll = lerp(s.roll, 0, dt * 0.55);
  s.pitch = clamp(s.pitch, -P.maxPitch, P.maxPitch);
  s.roll = clamp(s.roll, -P.maxRoll, P.maxRoll);

  // Coordinated turn from bank.
  const turnRate = (P.gravity * Math.tan(s.roll)) / Math.max(s.speed, 13);
  s.heading += turnRate * dt;

  // --- speed dynamics ---
  const altThrust = 1 - clamp(s.pos.y / 5200, 0, 0.3);
  const induced = 0.6 * Math.pow(Math.max(0, s.pitch), 2) * (P.stallSpeed / Math.max(s.speed, 10));
  const accel =
    effThrottle * P.maxThrustAccel * altThrust -
    P.dragK * s.speed * s.speed -
    P.gravity * Math.sin(s.pitch) -
    induced;
  s.speed = clamp(s.speed + accel * dt, 0, 120);

  // --- ridge lift: the northerly wind is deflected up windward slopes ---
  // Slopes that rise toward the south face the wind; close to them the air
  // itself climbs. Flying the lift band saves fuel and regains height —
  // the valley rewards pilots who read the terrain.
  {
    const ahead = env.heightAt(s.pos.x, s.pos.z + 70);
    const behind = env.heightAt(s.pos.x, s.pos.z - 70);
    const slopeZ = (ahead - behind) / 140; // dH/dz; negative = rises southward
    const windward = clamp(-slopeZ * -env.wind.z * 0.55, 0, 3.4);
    const proximity = clamp(1 - s.agl / 420, 0, 1);
    s.lift = windward * proximity;
  }

  // --- vertical motion + stall ---
  const pitchDeg = s.pitch * 57.2958;
  const sink =
    2.1 *
    Math.pow(P.stallSpeed / Math.max(s.speed, 8), 2) *
    (1 + Math.max(0, pitchDeg - 7) * 0.07);
  s.vy = s.speed * Math.sin(s.pitch) - Math.min(sink, 26) + s.lift;
  const wasStalled = s.stalled;
  s.stalled = s.speed < P.stallSpeed && s.pitch > -0.05;
  if (s.stalled) {
    // Nose drops on its own; the pilot must unload to recover.
    s.pitch -= dt * 0.55;
    if (!wasStalled) events.push({ type: 'stall' });
  }

  // --- integrate position (air velocity + wind) ---
  const hs = s.speed * Math.cos(s.pitch);
  s.pos.x += (Math.sin(s.heading) * hs + env.wind.x) * dt;
  s.pos.z += (Math.cos(s.heading) * hs + env.wind.z) * dt;
  s.pos.y += s.vy * dt;

  // World edge: gentle invisible wall of mountains.
  const lim = 6600;
  s.pos.x = clamp(s.pos.x, -lim, lim);
  s.pos.z = clamp(s.pos.z, -lim, lim);

  // --- ground contact ---
  const gy = env.heightAt(s.pos.x, s.pos.z);
  const gearH = s.gearDown ? P.gearHeight : P.bellyHeight;
  if (s.pos.y <= gy + gearH) {
    if (s.vy > 0.35 && s.speed > P.stallSpeed) {
      // Rising terrain brushed a climbing aircraft: a scrape, not a
      // landing. Nudge clear and keep flying.
      s.pos.y = gy + gearH + 0.25;
      s.damage = Math.min(100, s.damage + 2);
      events.push({ type: 'scrape' });
      return events;
    }
    const sinkRate = -s.vy;
    const strip = env.stripAt(s.pos.x, s.pos.z);
    const ahead = env.heightAt(
      s.pos.x + Math.sin(s.heading) * 30,
      s.pos.z + Math.cos(s.heading) * 30
    );
    const slopeOk = Math.abs(ahead - gy) < 7;
    const verdict = judgeTouchdown(s, sinkRate, strip, slopeOk);
    s.touchdown = {
      sink: sinkRate,
      onStrip: strip ? strip.name : null,
      quality: verdict.outcome,
      speed: s.speed,
      x: s.pos.x,
      z: s.pos.z,
    };
    if (verdict.outcome === 'crash') {
      s.damage = 100;
      s.crashed = true;
      s.pos.y = gy + 0.5;
      s.speed = 0;
      events.push({ type: 'crash' });
    } else {
      s.damage = Math.min(100, s.damage + verdict.damage);
      s.pos.y = gy + gearH;
      if (verdict.outcome === 'hard' && s.speed > 30 && s.gearDown) {
        // Bounce off the gear: back into the air, slower and sorrier.
        // A belly arrival never bounces — it slides.
        s.vy = 2.2;
        s.speed *= 0.82;
        events.push({ type: 'bounce', sink: sinkRate });
      } else {
        s.onGround = true;
        s.vy = 0;
        s.groundStrip = strip;
        events.push({ type: 'touchdown', sink: sinkRate, quality: verdict.outcome });
      }
      if (s.damage >= 100) {
        s.crashed = true;
        events.push({ type: 'crash' });
      }
    }
  }
  return events;
}
