import { computeCameraBasis, createOrbitCamera } from '../src/scene/camera.js';
import {
  advanceFlight, cockpitView, dot, INNER_LIMIT, launch, OUTER_LIMIT,
  setLock, shadowAngle, steer, type PilotInput,
} from '../src/scene/flight.js';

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
    check(range() >= INNER_LIMIT - 1e-8 && range() <= OUTER_LIMIT + 1e-8, 'flight envelope');
    for (const axis of [ship.forward, ship.right, ship.up]) {
      check(Math.abs(dot(axis, axis) - 1) < 1e-8, 'unit camera basis');
    }
    check(Math.abs(dot(ship.forward, ship.right)) < 1e-8 &&
          Math.abs(dot(ship.up, ship.forward)) < 1e-8 &&
          Math.abs(dot(ship.right, ship.up)) < 1e-8, 'orthogonal camera basis');
  }
}

check(INNER_LIMIT > 1 && INNER_LIMIT < 1.2, 'inner guard outside the horizon');
check(shadowAngle(1.5) === Math.PI / 2 && shadowAngle(1.2) > Math.PI / 2, 'photon sphere');
check(cockpitView(ship, 1).fovTan < start.fovTan * 0.8, 'boarding magnification');
fly(300);
check(Math.abs(range() - 19.5) < 1e-8 && facing() > 0.999999, 'cruise drift');
fly(60, { lift: 1, roll: -1 });
check(Math.abs(range() - 19.5) < 1e-8 && facing() > 0.999999 && !ship.cruise, 'manual orbit');
fly(12, { forward: 1, boost: true });
check(ship.limit === 'inner' && Math.abs(range() - INNER_LIMIT) < 1e-8, 'inner limit');
fly(15, { strafe: 1, lift: -1, roll: 1 });
check(Math.abs(range() - INNER_LIMIT) < 1e-8 && facing() > 0.999999, 'near-horizon orbit');
fly(1, { brake: true });
const closeView = cockpitView(ship, 1);
check(Math.abs(ship.gaze - shadowAngle(range())) < 0.1, 'rim stays visible near the horizon');
for (const locked of [false, true, false, true]) {
  setLock(ship, locked);
  const view = cockpitView(ship, 1);
  check(dot(closeView.forward, view.forward) > 0.999999, 'no snap on rim lock change');
  check(dot(closeView.up, view.up) > 0.999999, 'roll preserved on rim lock change');
}
fly(1, { forward: -1 });
check(range() > 1.25 && ship.limit === null, 'can back away under rim lock');
fly(16, { forward: -1, boost: true });
check(ship.limit === 'outer' && Math.abs(range() - OUTER_LIMIT) < 1e-8, 'outer limit');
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
