// missions.js — four different jobs in the same valley, plus free flight.
// Ring Run (thread 8 gates against the clock), Ridge Landing (grease it onto
// the short north bench and stop in the box), Fuel Run (cross the ridge on a
// partial tank), Valley Drop (parachute crates to three riverside camps).
// Each run owns its setup, objective text, scoring, debrief.

import { clamp, v3, vnorm, vsub, vdot } from './math.js';
import { valleyCenter, riverX } from './terrain.js';
import { PHYS } from './config.js';

export const RING_RADIUS = 33;

export function buildRings(terrain) {
  const plan = [
    { z: -2350, off: 0, agl: 210 },
    { z: -1550, off: 190, agl: 300 },
    { z: -750, off: -170, agl: 245 },
    { z: 60, off: 120, agl: 360 },
    { z: 950, off: -210, agl: 320 },
    { z: 1850, off: 60, agl: 340 },
    { z: 2850, off: -120, agl: 330 },
    { z: 3800, off: 140, agl: 250 },
  ];
  const rings = plan.map((p, i) => {
    const x = valleyCenter(p.z) + p.off;
    return {
      index: i,
      pos: v3(x, terrain.heightAt(x, p.z) + p.agl, p.z),
      radius: RING_RADIUS,
      passed: false,
      normal: v3(0, 0, 1),
    };
  });
  for (let i = 0; i < rings.length; i++) {
    const a = rings[Math.max(0, i - 1)].pos;
    const b = rings[Math.min(rings.length - 1, i + 1)].pos;
    rings[i].normal = vnorm(vsub(b, a));
  }
  return rings;
}

export const MISSIONS = [
  {
    id: 'rings',
    key: '1',
    name: 'Ring Run',
    tagline: 'Thread 8 amber gates up the valley, against the clock.',
    brief: [
      'Take off from Ridge Home and fly the gate line north.',
      'Gates must be taken in order — the next one burns bright.',
      'Centre hits earn bonus. The clock starts at liftoff.',
    ],
  },
  {
    id: 'landing',
    key: '2',
    name: 'Ridge Landing',
    tagline: 'Put it down on the short North Bench strip — and stop in the box.',
    brief: [
      'You start on final, south of the bench. Gear is down.',
      'Touch down soft, stay centred, stop inside the lit box.',
      'The bench is short and the drop beyond it is not forgiving.',
    ],
  },
  {
    id: 'fuel',
    key: '3',
    name: 'Fuel Run',
    tagline: 'Cross the ridge to North Bench on a partial tank.',
    brief: [
      '55% fuel. A northerly headwind. A 540 m ridge in the way.',
      'Full throttle will not get you there — nurse the climb,',
      'cruise lean, and glide the descent. Land and stop to finish.',
    ],
  },
  {
    id: 'drop',
    key: '4',
    name: 'Valley Drop',
    tagline: 'Drop supply crates to three riverside camps, then come home.',
    brief: [
      'Three camps wait along the river, marked by orange smoke.',
      'Press X (or click) to drop a crate — low and slow lands it close.',
      'Deliver all three, then land back at Ridge Home. Crates reload',
      'when you stop at home; the clock keeps running.',
    ],
  },
  {
    id: 'free',
    key: '0',
    name: 'Free Flight',
    tagline: 'No clock, no gates. Just the valley.',
    brief: [
      'Explore the valley, practise landings on both strips.',
      'Refuel and repair by stopping at Ridge Home.',
      'Press Esc for the mission board when you are done.',
    ],
  },
];

function parkAtStrip(s, strip, terrain, fuel) {
  s.pos = v3(strip.cx, strip.elev + 1.15, strip.southZ + 60);
  s.heading = 0;
  s.pitch = 0;
  s.roll = 0;
  s.speed = 0;
  s.vy = 0;
  s.throttle = 0;
  s.fuel = fuel;
  s.damage = 0;
  s.gearDown = true;
  s.onGround = true;
  s.crashed = false;
  s.touchdown = null;
  s.agl = 0;
}

function grade(score, max) {
  const r = score / max;
  if (r >= 0.88) return 'S';
  if (r >= 0.72) return 'A';
  if (r >= 0.52) return 'B';
  if (r >= 0.32) return 'C';
  return 'D';
}

// Riverside camps for Valley Drop: flat meadow spots beside the river,
// each flying orange smoke so the drop run reads from altitude.
export function buildCamps(terrain) {
  const plan = [
    { name: 'Pine Camp', z: -1450, side: 120 },
    { name: 'Ford Camp', z: 420, side: -150 },
    { name: 'Bench Camp', z: 3050, side: 130 },
  ];
  return plan.map((p, i) => {
    const x = riverX(p.z) + p.side;
    return {
      index: i,
      name: p.name,
      pos: v3(x, terrain.heightAt(x, p.z), p.z),
      delivered: false,
      bestDist: null,
      points: 0,
    };
  });
}

export const CRATE_SCORE = [
  { maxDist: 25, points: 300, label: 'BULLSEYE' },
  { maxDist: 60, points: 210, label: 'ON THE CAMP' },
  { maxDist: 120, points: 120, label: 'DELIVERED' },
  { maxDist: 200, points: 50, label: 'A LONG WALK' },
];

export function createRun(missionId, terrain) {
  const mission = MISSIONS.find((m) => m.id === missionId) || MISSIONS[0];
  const run = {
    mission,
    terrain,
    rings: missionId === 'rings' ? buildRings(terrain) : [],
    camps: missionId === 'drop' ? buildCamps(terrain) : [],
    crates: [], // falling / landed crates: {pos, vel, age, landed}
    cratesAboard: 4,
    dropsMade: 0,
    nextRing: 0,
    centreBonus: 0,
    timer: 0,
    timerRunning: false,
    complete: false,
    failed: false,
    failReason: '',
    score: 0,
    maxScore: 1000,
    lines: [],
    prevPos: null,
    stopTimer: 0,
    finalTouchdown: null,
  };

  run.setup = (s) => {
    if (missionId === 'landing') {
      const far = terrain.strips.far;
      s.pos = v3(far.cx - 140, far.elev + 215, far.southZ - 2400);
      s.heading = Math.atan2(140, 2400);
      s.pitch = -0.02;
      s.roll = 0;
      s.speed = 46;
      s.vy = -1.5;
      s.throttle = 0.42;
      s.fuel = 70;
      s.damage = 0;
      s.gearDown = true;
      s.onGround = false;
      s.crashed = false;
      s.touchdown = null;
      run.timerRunning = true;
    } else if (missionId === 'fuel') {
      parkAtStrip(s, terrain.strips.home, terrain, 55);
    } else {
      parkAtStrip(s, terrain.strips.home, terrain, 100);
    }
    run.prevPos = v3(s.pos.x, s.pos.y, s.pos.z);
  };

  run.objective = (s) => {
    if (run.complete) return 'Mission complete';
    if (run.failed) return run.failReason;
    if (missionId === 'rings') {
      if (!run.timerRunning) return 'Take off — clock starts at liftoff';
      return `Gate ${Math.min(run.nextRing + 1, 8)}/8 — follow the bright ring`;
    }
    if (missionId === 'landing') {
      if (s.onGround && s.groundStrip && s.groundStrip.name === 'North Bench') {
        return 'Roll out — stop inside the lit box';
      }
      return 'Land on North Bench and stop in the box';
    }
    if (missionId === 'fuel') {
      if (s.fuel <= 0) return 'Engine dry — glide for North Bench';
      return `Reach North Bench — fuel ${Math.round(s.fuel)}%`;
    }
    if (missionId === 'drop') {
      const left = run.camps.filter((c) => !c.delivered);
      if (!run.timerRunning) return 'Take off — three camps are waiting';
      if (left.length === 0) return 'All camps supplied — land back at Ridge Home';
      const camp = left[0];
      return `${camp.name}: low & slow, X drops a crate (${run.cratesAboard} aboard)`;
    }
    return 'Free flight — land at Ridge Home to refuel & repair';
  };

  // Next camp still waiting for its crate (HUD marker + minimap).
  run.nextCamp = () => run.camps.find((c) => !c.delivered) || null;

  // Release one crate from the belly pod. It inherits the aircraft's
  // velocity, free-falls briefly, then the parachute opens and the
  // northerly wind takes its share — release point is a judgement call.
  run.dropCrate = (s) => {
    if (missionId !== 'drop' || run.complete || run.failed) return null;
    if (s.onGround || run.cratesAboard <= 0) return null;
    run.cratesAboard--;
    run.dropsMade++;
    const crate = {
      pos: v3(s.pos.x, s.pos.y - 1.2, s.pos.z),
      vel: v3(Math.sin(s.heading) * s.speed, s.vy - 1, Math.cos(s.heading) * s.speed),
      age: 0,
      landed: false,
      scored: false,
    };
    run.crates.push(crate);
    return crate;
  };

  function finish(score, max, lines, failed = false, reason = '') {
    run.complete = !failed;
    run.failed = failed;
    run.failReason = reason;
    run.score = Math.max(0, Math.round(score));
    run.maxScore = max;
    run.lines = lines;
    run.grade = failed ? '—' : grade(run.score, max);
  }
  run.finish = finish;

  run.update = (s, dt, flightEvents) => {
    const events = [];
    if (run.complete || run.failed) return events;
    if (run.timerRunning) run.timer += dt;

    for (const e of flightEvents) {
      if (e.type === 'liftoff' && missionId !== 'landing') run.timerRunning = true;
      if (e.type === 'touchdown') run.finalTouchdown = s.touchdown;
      if (e.type === 'crash') {
        finish(0, run.maxScore, [['Aircraft wrecked', '']], true, 'Aircraft wrecked');
        events.push({ type: 'missionEnd' });
        return events;
      }
    }

    if (missionId === 'rings') {
      const ring = run.rings[run.nextRing];
      if (ring && run.prevPos) {
        const before = vdot(vsub(run.prevPos, ring.pos), ring.normal);
        const after = vdot(vsub(s.pos, ring.pos), ring.normal);
        if (before < 0 && after >= 0) {
          const d = vsub(s.pos, ring.pos);
          const along = vdot(d, ring.normal);
          const radial = Math.sqrt(Math.max(0, vdot(d, d) - along * along));
          if (radial <= ring.radius) {
            ring.passed = true;
            const bonus = Math.round(50 * (1 - radial / ring.radius));
            run.centreBonus += bonus;
            run.nextRing++;
            events.push({ type: 'ring', index: ring.index, bonus, pos: ring.pos });
            if (run.nextRing >= run.rings.length) {
              const timeScore = clamp(700 - run.timer * 2.1, 60, 700);
              const dmg = Math.round(s.damage * 2.5);
              finish(timeScore + run.centreBonus - dmg, 1100, [
                ['Time', `${run.timer.toFixed(1)} s`],
                ['Time score', Math.round(timeScore)],
                ['Centre bonuses', run.centreBonus],
                ['Damage penalty', `-${dmg}`],
              ]);
              events.push({ type: 'missionEnd' });
            }
          } else {
            events.push({ type: 'ringMiss', index: ring.index });
          }
        }
      }
    }

    if (missionId === 'landing' || missionId === 'fuel') {
      const far = terrain.strips.far;
      const stopped = s.onGround && s.speed < 0.5;
      if (stopped) run.stopTimer += dt;
      else run.stopTimer = 0;

      if (missionId === 'landing' && stopped && run.stopTimer > 0.6) {
        if (s.groundStrip && s.groundStrip.name === 'North Bench') {
          const td = run.finalTouchdown || { sink: 3, x: s.pos.x, z: s.pos.z };
          const soft = Math.round(320 * clamp(1 - td.sink / 4.2, 0, 1));
          const across = Math.abs(s.pos.x - far.cx);
          const centre = Math.round(200 * clamp(1 - across / (far.width / 2), 0, 1));
          const alongStop = s.pos.z - far.southZ;
          const inBox = alongStop >= far.stopZone.from && alongStop <= far.stopZone.to;
          const boxDist = inBox
            ? 0
            : Math.min(Math.abs(alongStop - far.stopZone.from), Math.abs(alongStop - far.stopZone.to));
          const box = inBox ? 320 : Math.round(320 * clamp(1 - boxDist / 220, 0, 1));
          const timeBonus = Math.round(clamp(160 - run.timer * 1.2, 0, 160));
          const dmg = Math.round(s.damage * 2.5);
          finish(soft + centre + box + timeBonus - dmg, 1000, [
            ['Touchdown sink', `${td.sink.toFixed(1)} m/s`],
            ['Softness', soft],
            ['Centreline', centre],
            ['Stop box', inBox ? `${box} (in the box)` : box],
            ['Time bonus', timeBonus],
            ['Damage penalty', `-${dmg}`],
          ]);
          events.push({ type: 'missionEnd' });
        } else {
          finish(0, 1000, [['Stopped off the bench strip', '']], true, 'Stopped off-strip');
          events.push({ type: 'missionEnd' });
        }
      }

      if (missionId === 'fuel' && stopped && run.stopTimer > 0.6) {
        if (s.groundStrip && s.groundStrip.name === 'North Bench') {
          const fuelScore = Math.round(s.fuel * 9);
          const timeBonus = Math.round(clamp(420 - run.timer * 1.1, 0, 420));
          const dmg = Math.round(s.damage * 2.5);
          finish(180 + fuelScore + timeBonus - dmg, 1100, [
            ['Flight time', `${run.timer.toFixed(1)} s`],
            ['Fuel remaining', `${Math.round(s.fuel)}%`],
            ['Fuel score', fuelScore],
            ['Time bonus', timeBonus],
            ['Damage penalty', `-${dmg}`],
          ]);
          events.push({ type: 'missionEnd' });
        } else if (s.fuel <= 0) {
          finish(0, 1100, [['Stranded short of the bench', '']], true, 'Stranded — tanks dry');
          events.push({ type: 'missionEnd' });
        }
      }
    }

    if (missionId === 'drop') {
      // --- crate physics: free-fall, parachute, wind drift, touchdown ---
      for (const crate of run.crates) {
        if (crate.landed) continue;
        crate.age += dt;
        if (crate.age < 0.7) {
          crate.vel.y -= 9.81 * dt;
        } else {
          // Under canopy: sink settles near 4.5 m/s, forward speed bleeds
          // off, and the wind pushes the crate down-valley.
          crate.vel.y += (-4.5 - crate.vel.y) * Math.min(1, dt * 2.2);
          crate.vel.x += (PHYS.wind.x * 0.55 - crate.vel.x) * Math.min(1, dt * 0.8);
          crate.vel.z += (PHYS.wind.z * 0.55 - crate.vel.z) * Math.min(1, dt * 0.8);
        }
        crate.pos.x += crate.vel.x * dt;
        crate.pos.y += crate.vel.y * dt;
        crate.pos.z += crate.vel.z * dt;
        const groundY = terrain.heightAt(crate.pos.x, crate.pos.z);
        if (crate.pos.y <= groundY + 0.4) {
          crate.pos.y = groundY + 0.4;
          crate.landed = true;
          // Score against the nearest camp still waiting.
          let best = null;
          for (const camp of run.camps) {
            if (camp.delivered) continue;
            const d = Math.hypot(crate.pos.x - camp.pos.x, crate.pos.z - camp.pos.z);
            if (!best || d < best.d) best = { camp, d };
          }
          let label = 'LOST IN THE VALLEY';
          let points = 0;
          if (best) {
            for (const band of CRATE_SCORE) {
              if (best.d <= band.maxDist) {
                points = band.points;
                label = band.label;
                break;
              }
            }
            if (points > 0) {
              best.camp.delivered = true;
              best.camp.bestDist = best.d;
              best.camp.points = points;
            }
          }
          crate.scored = true;
          crate.scoreLabel = label;
          crate.scorePoints = points;
          crate.scoreCamp = best ? best.camp.name : '';
          crate.scoreDist = best ? best.d : -1;
          events.push({ type: 'crateLanded', crate, label, points, camp: crate.scoreCamp, dist: crate.scoreDist });
        }
      }

      const stopped = s.onGround && s.speed < 0.5;
      if (stopped) run.stopTimer += dt;
      else run.stopTimer = 0;

      // Reload at home: fresh crates, clock keeps running.
      if (stopped && s.groundStrip && s.groundStrip.name === 'Ridge Home' && run.cratesAboard < 4) {
        run.cratesAboard = 4;
        events.push({ type: 'cratesReloaded' });
      }

      const delivered = run.camps.filter((c) => c.delivered).length;
      const falling = run.crates.some((c) => !c.landed);
      if (delivered === run.camps.length && stopped && run.stopTimer > 0.6) {
        if (s.groundStrip && s.groundStrip.name === 'Ridge Home') {
          const dropScore = run.camps.reduce((acc, c) => acc + c.points, 0);
          const timeBonus = Math.round(clamp(320 - run.timer * 0.9, 0, 320));
          const fuelBonus = Math.round(s.fuel * 1.6);
          const dmg = Math.round(s.damage * 2.5);
          finish(dropScore + timeBonus + fuelBonus - dmg, 1400, [
            ...run.camps.map((c) => [`${c.name} (${Math.round(c.bestDist)} m)`, c.points]),
            ['Flight time', `${run.timer.toFixed(1)} s`],
            ['Time bonus', timeBonus],
            ['Fuel bonus', fuelBonus],
            ['Damage penalty', `-${dmg}`],
          ]);
          events.push({ type: 'missionEnd' });
        }
      } else if (run.cratesAboard === 0 && !falling && delivered < run.camps.length) {
        // Out of crates away from home: the run is stranded unless the
        // pilot limps back for a reload — only fail once stopped off-strip.
        if (stopped && run.stopTimer > 1.2 && !(s.groundStrip && s.groundStrip.name === 'Ridge Home')) {
          finish(0, 1400, [['Stopped with camps still waiting', '']], true, 'Camps still waiting');
          events.push({ type: 'missionEnd' });
        }
      }
    }

    run.prevPos = v3(s.pos.x, s.pos.y, s.pos.z);
    return events;
  };

  return run;
}
