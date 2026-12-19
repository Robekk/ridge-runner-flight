// terrain.js — the alpine valley: a north-south heightfield with snow-capped
// walls, a meandering river on the floor, a cross-ridge with a flyable pass,
// and two airstrips (home in the south, a short bench strip in the north).

import { WORLD } from './config.js';
import { clamp, smoothstep, lerp, v3, vnorm, vsub, vcross } from './math.js';
import { makeNoise2D } from './random.js';

// The valley spine: where the floor (and river) runs at a given z.
export function valleyCenter(z) {
  return 620 * Math.sin(z * 0.00033) + 260 * Math.sin(z * 0.00091 + 1.7);
}
// The river meanders a little tighter than the valley itself.
export function riverX(z) {
  return valleyCenter(z) + 90 * Math.sin(z * 0.0016 + 0.6);
}
export function floorElev(z) {
  return 118 + 150 * smoothstep(-2200, 5200, z);
}

const RIDGE_Z = 2200;

function makeStrip(name, cz, length, width, elev, stopZone) {
  return {
    name,
    cx: valleyCenter(cz),
    cz,
    heading: 0, // strips run north-south, threshold at the south end
    length,
    width,
    elev,
    southZ: cz - length / 2,
    northZ: cz + length / 2,
    stopZone: stopZone || null, // {from, to} metres north of the south threshold
  };
}

export function buildTerrain(seed) {
  const noise = makeNoise2D(seed);
  const size = WORLD.size;
  const grid = WORLD.grid;
  const step = size / (grid - 1);
  const half = size / 2;

  const strips = {
    home: makeStrip('Ridge Home', -3600, 920, 30, floorElev(-3600) + 2, null),
    far: makeStrip('North Bench', 4600, 640, 26, floorElev(4600) + 34, {
      from: 200,
      to: 440,
    }),
  };

  function analyticHeight(x, z) {
    const vc = valleyCenter(z);
    const d = Math.abs(x - vc);
    const floor = floorElev(z);

    // Valley walls: smooth rise into big alpine massifs.
    const wall = Math.pow(smoothstep(620, 4300, d), 1.55);
    const ridgeNoise = 0.72 + 0.55 * (noise.fbm(x * 0.00042 + 7.3, z * 0.00042 - 2.1, 4) * 0.5 + 0.5);
    const mountains = wall * 2350 * ridgeNoise;

    // Cross-ridge across the valley with a lowered pass on the spine.
    const passDip = Math.exp(-Math.pow((x - valleyCenter(RIDGE_Z)) / 430, 2));
    const ridge =
      540 * Math.exp(-Math.pow((z - RIDGE_Z) / 680, 2)) * (1 - 0.74 * passDip) *
      (0.85 + 0.3 * (noise.fbm(x * 0.0011, z * 0.0011, 3) * 0.5 + 0.5));

    // Detail relief, scaled with altitude so the floor stays landable-flat.
    const detail = noise.fbm(x * 0.0016, z * 0.0016, 4) * (5 + mountains * 0.09);

    let h = floor + mountains + ridge + detail;

    // River channel carve.
    const rd = Math.abs(x - riverX(z));
    h -= 3.2 * Math.exp(-Math.pow(rd / 26, 2)) * (1 - smoothstep(200, 600, d));

    // Flatten graded benches for the strips. The bench is wide (the height
    // grid is 160 m, so a narrow pad would not survive sampling) with soft
    // outer slopes, like a real cut-and-fill airfield bench.
    for (const key of ['home', 'far']) {
      const s = strips[key];
      const across = Math.abs(x - s.cx);
      const along = Math.abs(z - s.cz);
      const benchHalf = Math.max(s.width * 4.2, 135);
      const fx = smoothstep(benchHalf * 2.0, benchHalf, across);
      const fz = smoothstep(s.length * 0.88, s.length * 0.6, along);
      const f = Math.min(fx, fz);
      if (f > 0) h = lerp(h, s.elev, f);
    }
    return h;
  }

  // Sample the grid.
  const heights = new Float32Array(grid * grid);
  for (let j = 0; j < grid; j++) {
    for (let i = 0; i < grid; i++) {
      heights[j * grid + i] = analyticHeight(-half + i * step, -half + j * step);
    }
  }

  function heightAt(x, z) {
    const gx = clamp((x + half) / step, 0, grid - 1.001);
    const gz = clamp((z + half) / step, 0, grid - 1.001);
    const i = Math.floor(gx);
    const j = Math.floor(gz);
    const fx = gx - i;
    const fz = gz - j;
    const a = heights[j * grid + i];
    const b = heights[j * grid + i + 1];
    const c = heights[(j + 1) * grid + i];
    const d = heights[(j + 1) * grid + i + 1];
    let h = lerp(lerp(a, b, fx), lerp(c, d, fx), fz);
    // On (or just beside) a strip the surface is exactly the strip
    // elevation, so touchdown physics matches the painted runway.
    for (const key of ['home', 'far']) {
      const s = strips[key];
      const across = Math.abs(x - s.cx) - (s.width / 2 + 6);
      const along = Math.abs(z - s.cz) - (s.length / 2 + 10);
      const outside = Math.max(across, along);
      if (outside < 46) {
        h = lerp(s.elev, h, smoothstep(0, 46, outside));
      }
    }
    return h;
  }

  function stripAt(x, z) {
    // The gravel apron counts as strip surface: it is flat, graded and
    // landable, just scored worse on centreline discipline.
    for (const key of ['home', 'far']) {
      const s = strips[key];
      if (Math.abs(x - s.cx) <= s.width / 2 + 14 && z >= s.southZ - 8 && z <= s.northZ + 8) {
        return s;
      }
    }
    return null;
  }

  // Per-quad render data: world corners, base colour, face normal.
  const SNOW = [243, 247, 250];
  const ROCK = [122, 108, 96];
  const ROCK_DARK = [92, 82, 76];
  const GRASS = [92, 138, 74];
  const DRY = [150, 156, 92];
  const FOREST = [52, 92, 54];
  const MEADOW = [128, 140, 84];
  const SAND = [198, 180, 134];

  // Continuous colour mixing (no hard class thresholds): vegetation blends
  // by moisture noise, rock takes over by slope with height-banded strata
  // tinting, snow feathers in around the snowline, and the river bank
  // fades to sand. Blending is what keeps the 135 m quads from reading as
  // a checkerboard in stills.
  function mix3(a, b, t) {
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  }

  function quadColor(cx, cz, h, normalY) {
    const n = noise.fbm(cx * 0.0009 + 3.1, cz * 0.0009 - 5.2, 3) * 0.5 + 0.5;
    const nFine = noise.fbm(cx * 0.004 - 1.7, cz * 0.004 + 6.4, 2) * 0.5 + 0.5;
    const snowLine = 1420 + n * 220;

    // Vegetation: dry meadow -> grass -> forest by moisture, thinning with height.
    let col = mix3(DRY, GRASS, smoothstep(0.3, 0.58, n));
    col = mix3(col, FOREST, smoothstep(0.55, 0.82, n) * (1 - smoothstep(900, 1250, h)));
    col = mix3(col, MEADOW, smoothstep(snowLine - 420, snowLine - 120, h) * 0.75);

    // River bank sand, feathered by distance to the channel.
    const rd = Math.abs(cx - riverX(cz));
    const bank = (1 - smoothstep(38, 95, rd)) * (1 - smoothstep(floorElev(cz) + 14, floorElev(cz) + 34, h));
    col = mix3(col, SAND, bank * 0.9);

    // Rock by slope, with sedimentary strata bands so cliffs read layered.
    const strata = 0.5 + 0.5 * Math.sin(h * 0.045 + nFine * 2.4);
    const rock = mix3(ROCK_DARK, ROCK, 0.35 + strata * 0.45);
    col = mix3(col, rock, smoothstep(0.72, 0.5, normalY));

    // Snow feathers in above the line on gentler faces.
    const snowT = smoothstep(snowLine - 90, snowLine + 130, h) * smoothstep(0.34, 0.52, normalY);
    col = mix3(col, SNOW, snowT);

    // Fine grain so neighbouring quads never sit perfectly flat.
    const grain = 0.94 + nFine * 0.1;
    return [col[0] * grain, col[1] * grain, col[2] * grain];
  }

  // Smooth vertex normals from central differences: shading then flows
  // across quad borders instead of faceting at every grid line.
  const vertexNormals = new Array(grid * grid);
  for (let j = 0; j < grid; j++) {
    for (let i = 0; i < grid; i++) {
      const i0 = Math.max(0, i - 1);
      const i1 = Math.min(grid - 1, i + 1);
      const j0 = Math.max(0, j - 1);
      const j1 = Math.min(grid - 1, j + 1);
      const dhdx = (heights[j * grid + i1] - heights[j * grid + i0]) / ((i1 - i0) * step);
      const dhdz = (heights[j1 * grid + i] - heights[j0 * grid + i]) / ((j1 - j0) * step);
      vertexNormals[j * grid + i] = vnorm(v3(-dhdx, 1, -dhdz));
    }
  }

  const quads = [];
  for (let j = 0; j < grid - 1; j++) {
    for (let i = 0; i < grid - 1; i++) {
      const x0 = -half + i * step;
      const z0 = -half + j * step;
      const x1 = x0 + step;
      const z1 = z0 + step;
      const p00 = v3(x0, heights[j * grid + i], z0);
      const p10 = v3(x1, heights[j * grid + i + 1], z0);
      const p11 = v3(x1, heights[(j + 1) * grid + i + 1], z1);
      const p01 = v3(x0, heights[(j + 1) * grid + i], z1);
      const n00 = vertexNormals[j * grid + i];
      const n10 = vertexNormals[j * grid + i + 1];
      const n11 = vertexNormals[(j + 1) * grid + i + 1];
      const n01 = vertexNormals[(j + 1) * grid + i];
      const normal = vnorm(v3(
        (n00.x + n10.x + n11.x + n01.x) / 4,
        (n00.y + n10.y + n11.y + n01.y) / 4,
        (n00.z + n10.z + n11.z + n01.z) / 4
      ));
      const cx = (x0 + x1) / 2;
      const cz = (z0 + z1) / 2;
      const ch = (p00.y + p10.y + p11.y + p01.y) / 4;
      quads.push({
        pts: [p00, p10, p11, p01],
        center: v3(cx, ch, cz),
        normal,
        color: quadColor(cx, cz, ch, normal.y),
        gi: i,
        gj: j,
      });
    }
  }

  // One blur pass over quad colours: neighbours lend each other a little
  // tint so vegetation patches melt together instead of tiling.
  {
    const cols = grid - 1;
    const blurred = quads.map((q) => {
      let r = q.color[0] * 2;
      let g = q.color[1] * 2;
      let b = q.color[2] * 2;
      let wsum = 2;
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const ni = q.gi + di;
        const nj = q.gj + dj;
        if (ni < 0 || nj < 0 || ni >= cols || nj >= cols) continue;
        const nc = quads[nj * cols + ni].color;
        r += nc[0];
        g += nc[1];
        b += nc[2];
        wsum += 1;
      }
      return [r / wsum, g / wsum, b / wsum];
    });
    quads.forEach((q, idx) => {
      q.color = blurred[idx];
    });
  }

  // Coarser LOD quad sets from the same heightfield (stride 2 and 4).
  // Corners expand a few metres outward so LOD seams never crack open.
  function buildCoarseQuads(stride, expand) {
    const out = [];
    for (let j = 0; j + stride < grid; j += stride) {
      for (let i = 0; i + stride < grid; i += stride) {
        const x0 = -half + i * step;
        const z0 = -half + j * step;
        const x1 = x0 + step * stride;
        const z1 = z0 + step * stride;
        const cx = (x0 + x1) / 2;
        const cz = (z0 + z1) / 2;
        const grow = (p) => {
          const dx = p.x - cx;
          const dz = p.z - cz;
          const l = Math.hypot(dx, dz) || 1;
          return v3(p.x + (dx / l) * expand, p.y, p.z + (dz / l) * expand);
        };
        const p00 = grow(v3(x0, heights[j * grid + i], z0));
        const p10 = grow(v3(x1, heights[j * grid + i + stride], z0));
        const p11 = grow(v3(x1, heights[(j + stride) * grid + i + stride], z1));
        const p01 = grow(v3(x0, heights[(j + stride) * grid + i], z1));
        const ns = [
          vertexNormals[j * grid + i],
          vertexNormals[j * grid + i + stride],
          vertexNormals[(j + stride) * grid + i + stride],
          vertexNormals[(j + stride) * grid + i],
        ];
        const normal = vnorm(v3(
          (ns[0].x + ns[1].x + ns[2].x + ns[3].x) / 4,
          (ns[0].y + ns[1].y + ns[2].y + ns[3].y) / 4,
          (ns[0].z + ns[1].z + ns[2].z + ns[3].z) / 4
        ));
        const ch = (p00.y + p10.y + p11.y + p01.y) / 4;
        out.push({
          pts: [p00, p10, p11, p01],
          center: v3(cx, ch, cz),
          normal,
          color: quadColor(cx, cz, ch, normal.y),
        });
      }
    }
    return out;
  }
  const quads2 = buildCoarseQuads(2, 3);
  const quads4 = buildCoarseQuads(4, 7);

  // River ribbon points (rendered as a strip of quads hugging the channel).
  const river = [];
  for (let z = -half + 200; z < half - 200; z += 140) {
    const x = riverX(z);
    river.push({ x, z, y: heightAt(x, z) + 0.9 });
  }

  return { seed, size, grid, step, heights, quads, quads2, quads4, river, strips, heightAt, stripAt };
}
