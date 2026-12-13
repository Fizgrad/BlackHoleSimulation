import { computeCameraBasis, createOrbitCamera } from '../src/scene/camera.js';
import { advanceFlight, dot, launch, setLock, steer, type PilotInput } from '../src/scene/flight.js';

const idle: PilotInput = {
  forward: 0, strafe: 0, lift: 0, roll: 0, yaw: 0, pitch: 0, boost: false, brake: false,
};
const start = computeCameraBasis(createOrbitCamera());
const ship = launch(start, true);
const range = () => Math.hypot(...ship.pos);
const facing = () => -dot(ship.pos, ship.forward) / range();

function check(ok: boolean, message: string): void {
  if (!ok) throw Error(message);
}

function fly(seconds: number, controls: Partial<PilotInput> = {}): void {
  const input = { ...idle, ...controls };
  for (let i = 0; i < 100 * seconds; i++) {
    advanceFlight(ship, input, 0.01, 1);
    check(range() >= 4.2 - 1e-8 && range() <= 96 + 1e-8, 'flight envelope');
    for (const axis of [ship.forward, ship.right, ship.up]) {
      check(Math.abs(dot(axis, axis) - 1) < 1e-8, 'unit camera basis');
    }
    check(Math.abs(dot(ship.forward, ship.right)) < 1e-8 &&
          Math.abs(dot(ship.up, ship.forward)) < 1e-8 &&
          Math.abs(dot(ship.right, ship.up)) < 1e-8, 'orthogonal camera basis');
  }
}

fly(300);
check(Math.abs(range() - 19.5) < 1e-8 && facing() > 0.999999, 'cruise drift');
fly(60, { lift: 1, roll: -1 });
check(Math.abs(range() - 19.5) < 1e-8 && facing() > 0.999999 && !ship.cruise, 'manual orbit');
fly(12, { forward: 1, boost: true });
check(ship.limit === 'inner' && Math.abs(range() - 4.2) < 1e-8, 'inner limit');
fly(16, { forward: -1, boost: true });
check(ship.limit === 'outer' && Math.abs(range() - 96) < 1e-8, 'outer limit');
fly(1, { forward: 1 });
fly(1, { brake: true });
check(Math.hypot(...ship.velocity) === 0 && ship.limit === null, 'brake');
steer(ship, Math.PI, 0);
fly(2);
check(!ship.locked && facing() < -0.999999, 'reverse heading');
const before = range();
fly(0.5, { forward: 1 });
check(range() > before, 'free flight follows heading');
setLock(ship, true);
fly(4, { brake: true });
check(facing() > 0.999999, 'lock from directly behind');
console.log('Flight checks passed');
