import { soundScene } from '../src/audio/scene.js';
import { loopScore } from '../src/audio/score.js';
import { computeCameraBasis, createOrbitCamera } from '../src/scene/camera.js';
import { launch } from '../src/scene/flight.js';

function check(ok: boolean, message: string): void {
  if (!ok) throw Error(message);
}

// Different left/right signals and an artificial decoder mismatch at the
// end. The loop must meet the leading samples without touching the guards.
const rate = 1000;
const end = 145 * rate;
const channels = [1, -1].map(sign => {
  const channel = new Float32Array(146 * rate);
  channel.fill(0.5 * sign, 0, rate);
  channel.fill(-0.25 * sign, end - rate, end);
  return channel;
});
const buffer = {
  numberOfChannels: channels.length, sampleRate: rate, length: channels[0].length,
  getChannelData: (ch: number) => channels[ch],
};
loopScore(buffer);
for (const channel of channels) {
  const sign = Math.sign(channel[0]);
  check(channel[end - 500] === -0.25 * sign, 'crossfade starts at the original level');
  check(channel[end - 1] === channel[rate - 1], 'seam matches the preceding sample');
  check(!channel[rate] && !channel[end], 'guards and loop start left intact');
  for (let i = end - 499; i < end; i++) {
    const step = sign * (channel[i] - channel[i - 1]);
    check(step > 0 && step < 0.003, 'smooth monotonic crossfade');
  }
}
let rejected = false;
try { loopScore({ ...buffer, length: end - 1 }); } catch { rejected = true; }
check(rejected, 'reject incomplete music rather than looping silence');

const cam = createOrbitCamera();
const field = { rs: 1, diskInner: 3, diskOuter: 14 };
const visible = { disk: true, jets: true };
const ship = launch(computeCameraBasis(cam), true);
const read = () => soundScene(cam, field, visible, false, ship);
const orbit = soundScene(cam, field, visible, true, null);
check(!orbit.flying && orbit.cruising && read().flying, 'boarding during an orbit');
check(Math.abs(orbit.disk - read().disk) < 1e-6, 'no change in position on boarding');
ship.pos = [8, 0, 0];
ship.right = [1, 0, 0];
check(read().disk === 1 && read().jet === 0 && read().bearing === -1, 'disk, black hole to port');
ship.pos = [0, -12, 0];
check(read().disk < 0.05 && read().jet === 1, 'southern jet');
ship.pos = [0, 12, 0];
check(read().jet === 1, 'northern jet');
visible.disk = visible.jets = false;
check(read().disk === 0 && read().jet === 0, 'hidden plasma is silent');
console.log('Sound checks passed');
