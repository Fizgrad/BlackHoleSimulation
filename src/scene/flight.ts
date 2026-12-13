import type { CameraBasis } from './camera';

type Vec = CameraBasis['pos'];

export interface PilotInput {
  forward: number;
  strafe: number;
  lift: number;
  roll: number;
  yaw: number;
  pitch: number;
  boost: boolean;
  brake: boolean;
}

export interface Flight extends CameraBasis {
  velocity: Vec;
  locked: boolean;
  cruise: boolean;
  limit: 'inner' | 'outer' | null;
  // Remaining pointer rotation, in radians. Applied over several frames.
  turnX: number;
  turnY: number;
  bank: number;
  thrust: number;
}

export function launch(basis: CameraBasis, cruise: boolean): Flight {
  return {
    ...basis, velocity: [0, 0, 0], locked: true, cruise, limit: null,
    turnX: 0, turnY: 0, bank: 0, thrust: 0,
  };
}

export function dot(a: Vec, b: Vec): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function add(a: Vec, b: Vec, scale = 1): Vec {
  return [a[0] + b[0] * scale, a[1] + b[1] * scale, a[2] + b[2] * scale];
}

function mul(a: Vec, scale: number): Vec {
  return [a[0] * scale, a[1] * scale, a[2] * scale];
}

function unit(v: Vec): Vec {
  return mul(v, 1 / Math.hypot(...v));
}

function cross(a: Vec, b: Vec): Vec {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function rotate(v: Vec, axis: Vec, angle: number): Vec {
  const c = Math.cos(angle);
  return add(add(mul(v, c), cross(axis, v), Math.sin(angle)), axis, dot(v, axis) * (1 - c));
}

export function setLock(ship: Flight, locked: boolean): void {
  ship.locked = locked;
  if (!locked) ship.cruise = false;
  ship.turnX = ship.turnY = 0;
}

export function steer(ship: Flight, yaw: number, pitch: number): void {
  if (ship.locked) setLock(ship, false);
  ship.turnX += yaw;
  ship.turnY += pitch;
}

// Rotate the entire local frame. Rebuilding it from a fixed world "up"
// would flip the cabin when the pilot crosses either pole.
function turn(ship: Flight, axis: Vec, angle: number): void {
  ship.forward = rotate(ship.forward, axis, angle);
  ship.right = rotate(ship.right, axis, angle);
}

function aim(ship: Flight, input: PilotInput, dt: number): void {
  const { yaw, pitch, roll } = input;
  if (yaw || pitch) steer(ship, yaw * dt, pitch * dt);
  if (ship.locked) {
    const target = mul(unit(ship.pos), -1);
    const axis = cross(ship.forward, target);
    const sine = Math.hypot(...axis);
    const angle = Math.atan2(sine, dot(ship.forward, target));
    // An exact 180° reversal doesn't specify an axis. Turn around local up.
    const step = Math.min(2.6 * dt, angle * (1 - Math.exp(-9 * dt)));
    // Snap once aligned. Using the reversal fallback for tiny alignment
    // errors introduces a consistent radial drift on long cruises.
    if (angle < 1e-8) ship.forward = target;
    else turn(ship, sine > 1e-8 ? unit(axis) : ship.up, step);
  } else {
    const response = 1 - Math.exp(-19 * dt);
    turn(ship, ship.up, -ship.turnX * response);
    turn(ship, ship.right, ship.turnY * response);
    ship.turnX *= 1 - response;
    ship.turnY *= 1 - response;
  }
  if (roll) turn(ship, ship.forward, roll * 1.15 * dt);
  ship.forward = unit(ship.forward);
  ship.up = unit(cross(ship.right, ship.forward));
  ship.right = cross(ship.forward, ship.up);
}

// Flight assist, not a free-fall geodesic. In lock mode parallel-transport
// the ship and its velocity along a great circle; only radial thrust changes
// the orbital radius. In free flight velocity stays in world space.
function translate(ship: Flight, dt: number, rs: number): void {
  const r = Math.hypot(...ship.pos);
  const radial = mul(ship.pos, 1 / r);
  const vr = dot(ship.velocity, radial);
  const tangent = add(ship.velocity, radial, -vr);
  const speed = Math.hypot(...tangent);
  if (ship.locked) {
    ship.pos = mul(radial, r + vr * dt);
    if (speed > 1e-8) {
      const axis = unit(cross(radial, tangent));
      const angle = speed * dt / r;
      ship.pos = rotate(ship.pos, axis, angle);
      ship.velocity = rotate(ship.velocity, axis, angle);
      turn(ship, axis, angle);
    }
  } else {
    ship.pos = add(ship.pos, ship.velocity, dt);
  }
  const radius = Math.hypot(...ship.pos);
  const min = 4.2 * rs, max = 96 * rs;
  ship.limit = radius <= min + 0.002 * rs ? 'inner' : radius >= max - 0.002 * rs ? 'outer' : null;
  if (radius < min || radius > max) {
    const outward = mul(ship.pos, 1 / radius);
    ship.pos = mul(outward, radius < min ? min : max);
    ship.velocity = add(ship.velocity, outward, -dot(ship.velocity, outward));
  }
}

export function advanceFlight(ship: Flight, input: PilotInput, dt: number, rs: number): void {
  const { forward, lift, strafe, brake, boost } = input;
  if (brake || forward || lift || strafe) ship.cruise = false;
  const side = ship.cruise ? 0.52 : strafe;
  const distance = Math.hypot(...ship.pos) / rs;
  const topSpeed = Math.min(6.2, 0.34 * distance) * (boost ? 2.15 : 1);
  const throttle = brake ? 0 : topSpeed * rs / Math.max(1, Math.hypot(forward, side, lift));
  const desired = add(add(mul(ship.forward, forward), ship.up, lift), ship.right, side);
  const response = 1 - Math.exp(-(brake ? 16 : 3.6) * dt);
  ship.velocity = add(mul(ship.velocity, 1 - response), desired, throttle * response);
  if (Math.hypot(...ship.velocity) < rs * 0.0001) ship.velocity = [0, 0, 0];
  ship.bank += ((brake ? 0 : -side * 0.085) - ship.bank) * response;
  ship.thrust += ((brake ? 0 : forward * (boost ? 1 : 0.45)) - ship.thrust) * response;
  translate(ship, dt, rs);
  aim(ship, input, dt);
}

// Keep the optical axis above the dashboard; bank slightly under lateral load.
export function cockpitView(ship: Flight): CameraBasis {
  const c = Math.cos(ship.bank), s = Math.sin(ship.bank);
  return {
    pos: ship.pos, forward: ship.forward,
    right: add(mul(ship.right, c), ship.up, s),
    up: add(mul(ship.up, c), ship.right, -s),
    fovTan: 0.565 + 0.045 * ship.thrust,
  };
}
