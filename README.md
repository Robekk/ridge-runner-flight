# Ridge Runner — alpine flight

[![make.fun · best-flight-game-20261219-1200](https://make.fun/badge/best-flight-game-20261219-1200.svg)](https://make.fun/bounty/best-flight-game-20261219-1200?utm_source=github&utm_medium=readme&utm_campaign=best-flight-game-20261219-1200)
[![rank](https://make.fun/badge/best-flight-game-20261219-1200/Robekk/ridge-runner-flight/rank.svg)](https://make.fun/bounty/best-flight-game-20261219-1200/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-flight-game-20261219-1200)
[![reward](https://make.fun/badge/best-flight-game-20261219-1200/Robekk/ridge-runner-flight/reward.svg)](https://make.fun/bounty/best-flight-game-20261219-1200?utm_source=github&utm_medium=readme&utm_campaign=best-flight-game-20261219-1200)

An entry in make.fun's [Make the best flight game](https://make.fun/bounty/best-flight-game-20261219-1200)
bounty. A complete flight game in one alpine valley: snow-capped walls, a
meandering river, two airstrips and a cross-ridge with a flyable pass
between them. Static files only — open `game/index.html` in a desktop
browser, or serve it locally with `node serve.ts` and visit
http://localhost:8080.

## Fly

- **Pitch** W/S or ↑/↓ · **Bank** A/D or ←/→ · mouse steers too
- **Throttle** Shift/Ctrl or mouse wheel · **Brake** Space · **Gear** G
- **Drop crate** X or mouse click (Valley Drop)
- **C** cockpit/chase · **P/Esc** pause · **R** restart · **M** mute

## Missions

1. **Ring Run** — thread 8 amber gates up the valley against the clock;
   centre hits pay bonus.
2. **Ridge Landing** — grease it onto the short North Bench strip and stop
   inside the lit box; PAPI lights call the glidepath.
3. **Fuel Run** — cross the ridge to North Bench on 55% fuel into a
   headwind. Full throttle will not get you there; ridge lift on windward
   slopes is free height.
4. **Valley Drop** — drop parachute crates to three riverside camps marked
   by orange smoke, then land home. Low and slow lands them close; the
   wind takes its share.
5. **Free Flight** — no clock; refuel and repair by stopping at Ridge Home.

Damage from hard arrivals and terrain scrapes saps engine power and control
authority. Fuel burn is superlinear in throttle and climbs cost extra, so
every sortie is a small set of decisions.

## Structure

- `game/src/main.js` — boot, fixed-step loop, mode state machine
- `game/src/flight-model.js` — physics: throttle/pitch/roll discipline,
  coordinated turns, stall, ridge lift, fuel, damage, landing judgement
- `game/src/terrain.js` — the valley heightfield, river, strips
- `game/src/aircraft.js` — the low-poly bush plane + cockpit interior
- `game/src/render.js` — software-3D canvas renderer (own projection,
  painter-sorted polygons, sun shading + fog, rings, lit runways, camps)
- `game/src/hud.js` — tapes, compass, minimap, lit gauge panel, boards
- `game/src/missions.js` — the five jobs, scoring, debriefs
- `game/src/input.js` — keyboard + mouse controls
- `game/src/audio.js` — WebAudio synth (engine, wind, chimes, thuds)
- `game/src/shots.js` — deterministic screenshot staging (`?shot=…&seed=N`)
- `game/src/config.js` — world constants, flight tuning, palettes
- `game/src/math.js`, `game/src/random.js` — shared helpers, seeded noise

`main.ts` hands the entry in: it copies `game/` and `screenshots/` to the
output directory and writes `dossier.json` with the vendored make.fun
library. Run it with `mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts`.

MIT licensed. Original game — no commercial names, art or levels.
