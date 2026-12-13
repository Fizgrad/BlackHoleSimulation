import type { SoundScene } from './scene';

// A single noise table feeds independent filters. Offset the readers so
// the low, vibrating hull and the air escaping the hatch are uncorrelated.
function noiseTable(ctx: BaseAudioContext): AudioBuffer {
  const table = ctx.createBuffer(1, ctx.sampleRate * 4, ctx.sampleRate);
  const channel = table.getChannelData(0);
  let seed = 571;
  for (let i = 0; i < channel.length; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    channel[i] = seed / 2147483648 - 1;
  }
  return table;
}

// Echo taps, tuned to the score's glass notes. No feedback loop: a sound
// stops completely even if the pilot switches modes in quick succession.
function reflections(ctx: BaseAudioContext, output: AudioNode): GainNode {
  const send = ctx.createGain();
  send.connect(output);
  for (const [duration, volume, side] of [[0.19, 0.25, -0.62], [0.47, 0.14, 0.7], [0.93, 0.065, -0.4]]) {
    const delay = ctx.createDelay();
    delay.delayTime.value = duration;
    const blend = ctx.createGain();
    blend.gain.value = volume;
    const pan = ctx.createStereoPanner();
    pan.pan.value = side;
    send.connect(delay).connect(blend).connect(pan).connect(output);
  }
  return send;
}

export function createEffects(ctx: BaseAudioContext, output: AudioNode) {
  const noise = noiseTable(ctx);
  const echoes = reflections(ctx, output);

  function layer(pitch: number, bandwidth?: number) {
    const level = ctx.createGain();
    level.gain.value = 0;
    const pan = ctx.createStereoPanner();
    level.connect(pan).connect(output);
    if (bandwidth !== undefined) {
      const source = ctx.createBufferSource();
      source.buffer = noise;
      source.loop = true;
      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = pitch;
      filter.Q.value = bandwidth;
      source.connect(filter).connect(level);
      source.start(0, (pitch % 11) * 0.29);
      return { level: level.gain, pitch: filter.frequency, pan: pan.pan };
    }
    const source = ctx.createOscillator();
    source.frequency.value = pitch;
    source.connect(level);
    source.start();
    return { level: level.gain, pitch: source.frequency, pan: pan.pan };
  }

  const horizon = layer(82, 1.2);
  const resonance = layer(55);
  const plasma = layer(215, 3.7);
  const jet = layer(930, 7.5);
  const motor = layer(48);
  const turbine = layer(130, 2.4);
  const vents = layer(390, 0.73);

  // Asynchronous breaths run on the audio clock, not the render loop.
  // They keep the ship and horizon moving against a repeating score.
  function drift(param: AudioParam, period: number, depth: number): void {
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 1 / period;
    const scale = ctx.createGain();
    scale.gain.value = depth;
    lfo.connect(scale).connect(param);
    lfo.start();
  }
  drift(resonance.pitch, 37, 0.83);
  drift(horizon.pitch, 17, 12);
  drift(plasma.pitch, 8.3, 42);
  drift(plasma.pan, 14.3, 0.42);
  drift(jet.pitch, 3.8, 85);
  drift(motor.pitch, 6.8, 0.65);
  drift(turbine.pitch, 11, 18);
  drift(vents.pan, 13, 0.17);

  function tone(time: number, from: number, to: number, seconds: number, peak: number): void {
    const source = ctx.createOscillator();
    source.frequency.setValueAtTime(from, time);
    source.frequency.exponentialRampToValueAtTime(to, time + seconds * 0.68);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0, time);
    env.gain.linearRampToValueAtTime(peak, time + 0.014);
    env.gain.exponentialRampToValueAtTime(0.00001, time + seconds);
    source.connect(env).connect(echoes);
    source.start(time);
    source.stop(time + seconds);
  }

  function air(time: number, from: number, to: number, seconds: number, peak: number): void {
    const source = ctx.createBufferSource();
    source.buffer = noise;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.value = 1.15;
    filter.frequency.setValueAtTime(from, time);
    filter.frequency.exponentialRampToValueAtTime(to, time + seconds);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0, time);
    env.gain.linearRampToValueAtTime(peak, time + seconds * 0.18);
    env.gain.exponentialRampToValueAtTime(0.0001, time + seconds);
    source.connect(filter).connect(env).connect(output);
    source.start(time);
    source.stop(time + seconds);
  }

  let last: SoundScene | undefined;
  let nextCue = 0;
  function transition(now: number, scene: SoundScene): void {
    if (!last || now < nextCue) return;
    if (last.flying !== scene.flying) {
      // Pressure equalisation followed by a pair of cabin latches.
      if (scene.flying) {
        air(now, 900, 88, 1.05, 0.47);
        tone(now + 0.04, 143, 37, 1.3, 0.16);
        tone(now + 0.49, 220, 86, 0.24, 0.12);
        tone(now + 0.58, 370, 95, 0.21, 0.067);
      } else {
        air(now, 185, 1700, 0.87, 0.31);
        tone(now, 109, 55, 1.8, 0.085);
      }
    } else if (scene.limit && !last.limit) {
      tone(now, 220, 146.83, 0.84, 0.097);
      tone(now + 0.31, 164.81, 110, 1.2, 0.086);
    } else if (scene.braking && !last.braking && last.speed > 0.15) {
      air(now, 1750, 190, 0.65, 0.54);
      tone(now, 97, 38, 0.86, 0.124);
    } else if (scene.tracking !== last.tracking) {
      const first = scene.tracking ? 440 : 587.33;
      const second = scene.tracking ? 659.25 : 293.66;
      tone(now, first, first, 0.69, 0.089);
      tone(now + 0.16, second, second, 1.08, 0.073);
    } else if (scene.cruising && !last.cruising) {
      tone(now, 293.66, 293.66, 1.15, 0.066);
      tone(now + 0.23, 440, 440, 1.45, 0.039);
    } else if (scene.drive > 0.82 && last.drive <= 0.82) {
      air(now, 135, 800, 1.24, 0.46);
    } else return;
    nextCue = now + 0.16;
  }

  let nextMix = 0;
  // Don't queue new automation for a stationary camera or a steady cruise.
  const targets = new Map<AudioParam, number>();
  function smooth(param: AudioParam, value: number, response: number): void {
    const previous = targets.get(param);
    if (previous !== undefined && Math.abs(previous - value) < 0.00001) return;
    targets.set(param, value);
    param.setTargetAtTime(value, ctx.currentTime, response);
  }

  function update(scene: SoundScene, now = ctx.currentTime): void {
    transition(now, scene);
    last = scene;
    // Short button presses need every frame; smooth controls only need 25 Hz.
    if (now < nextMix) return;
    nextMix = now + 0.04;
    const near = Math.max(0, Math.min(1, (22 / scene.distance - 0.4) / 4.8));
    const velocity = Math.min(1, scene.speed / 12);
    const load = Math.max(velocity, scene.drive);
    smooth(horizon.level, 0.075 + 0.75 * near, 0.38);
    smooth(horizon.pitch, 102 - 51 * near, 0.44);
    smooth(horizon.pan, scene.bearing * 0.72, 0.24);
    smooth(resonance.level, 0.038 * near, 0.53);
    smooth(resonance.pitch, 55.26 - 18.3 * near, 0.5);
    smooth(plasma.level, 0.36 * scene.disk, 0.31);
    smooth(plasma.pitch, 215 + 280 * scene.disk, 0.42);
    smooth(jet.level, 0.34 * scene.jet, 0.18);
    smooth(jet.pitch, 930 - 500 * scene.jet, 0.25);
    smooth(jet.pan, scene.bearing * 0.7, 0.28);
    smooth(motor.level, scene.flying ? 0.027 + 0.053 * load : 0, 0.24);
    smooth(motor.pitch, 46 + 18 * velocity + 25 * load, 0.28);
    smooth(turbine.level, scene.flying ? 0.13 + 0.62 * load : 0, 0.22);
    smooth(turbine.pitch, 127 + 209 * load, 0.24);
    smooth(vents.level, 0.28 * load, 0.16);
    smooth(vents.pitch, 290 + 540 * load, 0.27);
    smooth(vents.pan, scene.strafe * 0.54, 0.12);
  }
  return { update };
}
