// Positions and exaggerated display radii are in Schwarzschild units.
// Each body has a fixed orbital plane, independent of the observer.
interface Orbit {
  distance: number;
  size: number;
  tilt: number;
  node: number;
  phase: number;
}

export const orbits: readonly Orbit[] = [
  { distance: 36, size: 0.09, tilt: 0.45, node: 5.30, phase: -1.33 },
  { distance: 16.25, size: 0.016, tilt: 0.25, node: 5.3598, phase: 1.4758 },
  { distance: 46, size: 0.136, tilt: 0.58, node: 1.8033, phase: 1.5850 },
];

export function orbitalRate(distance: number, inner: number, rate: number): number {
  return rate * (inner / distance) ** 1.5;
}

// Pack xyz and radius into one vec4 per body for the ray tracer. The
// epoch matches the initial gas phase and avoids integrating frame deltas.
export const EPOCH = 42;
export const BELT_RADIUS = 17.2;
export function updateOrbits(out: Float32Array, time: number, inner: number, rate: number): void {
  for (const [i, { distance, size, tilt, node, phase }] of orbits.entries()) {
    const a = phase - orbitalRate(distance, inner, rate) * (time - EPOCH);
    const u = distance * Math.sin(a);
    const v = distance * Math.cos(a) * Math.cos(tilt);
    out.set([Math.cos(node) * u + Math.sin(node) * v, distance * Math.cos(a) * Math.sin(tilt),
             Math.cos(node) * v - Math.sin(node) * u, size], i * 4);
  }
}
