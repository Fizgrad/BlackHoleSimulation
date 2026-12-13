import { BELT_RADIUS, EPOCH, orbitalRate, orbits, updateOrbits } from '../src/scene/orbits.js';

function check(ok: boolean, message: string): void {
  if (!ok) throw Error(message);
}

const start = new Float32Array(4 * orbits.length);
const frame = new Float32Array(start.length);
const [giant, rocky, star] = orbits;
check(rocky.size < giant.size && giant.size < star.size, 'relative body sizes');
check(giant.distance > 2 * BELT_RADIUS && giant.distance < star.distance, 'outer planet orbit');
// Keep even the outer edge of the rings small relative to the horizon.
check(giant.size * 2.07 < 0.5, 'ring system fits inside half a Schwarzschild radius');

updateOrbits(start, EPOCH, 3, 0.32);
for (const [i, body] of orbits.entries()) {
  const index = i * 4;
  check(body.distance - body.size > 14, 'outside the disk');
  check(Math.abs(body.distance - BELT_RADIUS) > 0.5 + body.size, 'clear of the debris ring');
  const period = 2 * Math.PI / orbitalRate(body.distance, 3, 0.32);
  for (const t of [0.25, 0.5, 1, 8192]) {
    updateOrbits(frame, EPOCH + t * period, 3, 0.32);
    const [x, y, z, size] = frame.subarray(index, index + 4);
    check(Math.abs(Math.hypot(x, y, z) - body.distance) < 1e-5, 'no radial drift');
    check(Math.abs(size - body.size) < 1e-6, 'display radius');
    const cosine = (x * start[index] + y * start[index + 1] + z * start[index + 2]) / body.distance ** 2;
    check(Math.abs(cosine - Math.cos(2 * Math.PI * t)) < 1e-5, 'orbital phase');
  }
}
updateOrbits(frame, EPOCH, 3, 0.32);
check(start.every((v, i) => v === frame[i]), 'repeatable across redraws and 4K exports');
console.log('Orbit checks passed');
