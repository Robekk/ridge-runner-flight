// config.js — world constants, flight tuning and time-of-day palettes.

export const WORLD = {
  size: 14000, // metres, square, centred on origin
  grid: 104, // heightfield vertices per side
  viewDist: 9200,
};

export const PHYS = {
  gravity: 9.81,
  stallSpeed: 22, // m/s
  maxThrustAccel: 7.0, // m/s^2 at sea level, full throttle
  dragK: 0.001, // quadratic drag -> ~83 m/s level max
  pitchRate: 0.85, // rad/s at full stick
  rollRate: 2.4, // rad/s at full stick
  maxPitch: 0.62, // rad
  maxRoll: 1.05, // rad (~60 deg)
  gearHeight: 1.15,
  bellyHeight: 0.72,
  wind: { x: 1.6, z: -6.0 }, // from the north: northbound = headwind
};

export const KNOTS = 1.94384;
export const FEET = 3.28084;

export const PALETTES = {
  morning: {
    name: 'morning',
    skyTop: [46, 105, 175],
    skyMid: [122, 178, 222],
    skyHorizon: [232, 222, 190],
    sunColor: [255, 236, 180],
    sunDir: { x: 0.62, y: 0.34, z: 0.28 },
    fog: [205, 222, 232],
    fogNear: 2600,
    fogFar: 9000,
    ambient: 0.52,
    diffuse: 0.62,
    tint: [1.03, 1.0, 0.94],
    water: [58, 122, 178],
    cloud: [255, 252, 246],
    lightGlow: 0.45,
    panelGlow: 0.25,
    stars: 0,
  },
  dusk: {
    name: 'dusk',
    skyTop: [38, 36, 82],
    skyMid: [126, 84, 128],
    skyHorizon: [244, 150, 88],
    sunColor: [255, 168, 92],
    sunDir: { x: -0.72, y: 0.1, z: 0.18 },
    fog: [196, 138, 116],
    fogNear: 1700,
    fogFar: 7200,
    ambient: 0.34,
    diffuse: 0.55,
    tint: [1.08, 0.82, 0.66],
    water: [66, 88, 140],
    cloud: [252, 196, 168],
    lightGlow: 1.0,
    panelGlow: 1.0,
    stars: 1,
  },
};

export const LIVERY = {
  cream: [242, 234, 216],
  red: [178, 44, 36],
  belly: [214, 206, 188],
  glass: [36, 70, 92],
  dark: [38, 40, 44],
  tire: [22, 22, 24],
};
