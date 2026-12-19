// input.js — keyboard + mouse flight controls.
// Stick: W/Up climb, S/Down descend, A/D or Left/Right bank (mouse steers
// the same stick when it has moved recently). Throttle: Shift/Ctrl or wheel.

import { clamp } from './math.js';

export class Input {
  constructor(target) {
    this.keys = new Set();
    this.pressed = new Set(); // edge-triggered, consumed by poll()
    this.mouseX = 0; // -1..1 from centre
    this.mouseY = 0;
    this.mouseSeenAt = -1e9;
    this.wheelAccum = 0;
    this.now = 0;

    target.addEventListener('keydown', (e) => {
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) {
        e.preventDefault();
      }
      if (!e.repeat) this.pressed.add(e.code);
      this.keys.add(e.code);
    });
    target.addEventListener('keyup', (e) => this.keys.delete(e.code));
    target.addEventListener('mousemove', (e) => {
      const w = target.innerWidth || 1280;
      const h = target.innerHeight || 720;
      this.mouseX = clamp((e.clientX / w - 0.5) * 2, -1, 1);
      this.mouseY = clamp((e.clientY / h - 0.5) * 2, -1, 1);
      this.mouseSeenAt = this.now;
    });
    target.addEventListener('mousedown', (e) => {
      if (e.button === 0) this.pressed.add('MouseDrop');
    });
    target.addEventListener(
      'wheel',
      (e) => {
        this.wheelAccum += e.deltaY < 0 ? 0.06 : -0.06;
      },
      { passive: true }
    );
  }

  // Called once per physics step. Returns stick/throttle state plus the set
  // of keys pressed since the last poll (for view/pause/restart toggles).
  poll(dt) {
    this.now += dt;
    const k = this.keys;
    let pitch = 0;
    let roll = 0;
    if (k.has('KeyW') || k.has('ArrowUp')) pitch += 1;
    if (k.has('KeyS') || k.has('ArrowDown')) pitch -= 1;
    if (k.has('KeyD') || k.has('ArrowRight')) roll += 1;
    if (k.has('KeyA') || k.has('ArrowLeft')) roll -= 1;

    // Mouse steers when fresh and the keyboard stick is neutral.
    if (pitch === 0 && roll === 0 && this.now - this.mouseSeenAt < 4) {
      const dz = 0.07;
      const mx = Math.abs(this.mouseX) < dz ? 0 : this.mouseX;
      const my = Math.abs(this.mouseY) < dz ? 0 : this.mouseY;
      pitch = clamp(-my * 1.35, -1, 1); // mouse up = climb
      roll = clamp(mx * 1.35, -1, 1);
    }

    let throttleDelta = this.wheelAccum;
    this.wheelAccum = 0;
    if (k.has('ShiftLeft') || k.has('ShiftRight')) throttleDelta += dt * 0.85;
    if (k.has('ControlLeft') || k.has('ControlRight')) throttleDelta -= dt * 0.85;
    if (k.has('Equal')) throttleDelta += dt * 0.85;
    if (k.has('Minus')) throttleDelta -= dt * 0.85;

    const pressed = this.pressed;
    this.pressed = new Set();
    return {
      pitch,
      roll,
      throttleDelta,
      throttleSet: null,
      brake: k.has('Space') || k.has('KeyB'),
      pressed,
    };
  }
}
