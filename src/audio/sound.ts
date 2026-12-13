import musicUrl from '../assets/aphelion.mp3';
import { createEffects } from './effects';
import { playScore } from './score';
import { soundScene } from './scene';

function mixer(ctx: AudioContext) {
  const master = ctx.createGain();
  master.gain.value = 0;
  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -5;
  limiter.knee.value = 3;
  limiter.ratio.value = 12;
  limiter.attack.value = 0.003;
  limiter.release.value = 0.3;
  master.connect(limiter).connect(ctx.destination);

  const music = ctx.createGain();
  const effects = ctx.createGain();
  music.connect(master);
  effects.connect(master);
  const fx = createEffects(ctx, effects);
  async function load(): Promise<void> {
    const response = await fetch(musicUrl);
    if (!response.ok) throw new Error(`Music request failed: ${response.status}`);
    const track = await ctx.decodeAudioData(await response.arrayBuffer());
    playScore(ctx, music, track);
  }
  return { ctx, master, music, effects, fx, load };
}

function volumeSlider(name: string, change: () => void): HTMLInputElement {
  const input = document.querySelector<HTMLInputElement>(`#${name}-volume`)!;
  const label = document.querySelector<HTMLOutputElement>(`#${name}-level`)!;
  const key = `schwarzschild.${name}`;
  try {
    const saved = localStorage.getItem(key);
    if (saved !== null && Number.isFinite(Number(saved))) input.value = saved;
  } catch { /* Private browsing: the in-memory settings still work. */ }
  label.value = input.value + '%';
  input.addEventListener('input', () => {
    label.value = input.value + '%';
    try { localStorage.setItem(key, input.value); } catch { /* Storage disabled. */ }
    change();
  });
  return input;
}

export function createSound() {
  const button = document.querySelector<HTMLButtonElement>('#sound')!;
  const status = document.querySelector<HTMLElement>('#sound-status')!;
  const music = volumeSlider('music', adjust);
  const effects = volumeSlider('effects', adjust);
  let bus: ReturnType<typeof mixer> | undefined;
  let enabled = false;
  let paused = false;
  let scoreStarted = false;
  let suspendTimer: number | undefined;

  function mix(): void {
    if (!bus) return;
    const now = bus.ctx.currentTime;
    bus.music.gain.setTargetAtTime(0.88 * (music.valueAsNumber / 100) ** 1.45, now, 0.055);
    const level = paused ? 0 : 0.96 * (effects.valueAsNumber / 100) ** 1.45;
    bus.effects.gain.setTargetAtTime(level, now, 0.055);
  }

  function startMusic(): void {
    if (!bus || !enabled || !music.valueAsNumber || scoreStarted) return;
    // Dragging a slider or toggling repeatedly must not start a second copy.
    scoreStarted = true;
    status.textContent = '';
    button.setAttribute('aria-busy', 'true');
    void bus.load().catch(err => {
      scoreStarted = false;
      console.warn('Music unavailable', err);
      if (enabled && music.valueAsNumber) status.textContent = 'Music unavailable · toggle sound to retry';
    }).finally(() => button.removeAttribute('aria-busy'));
  }

  function stop(): void {
    if (!bus) return;
    const { ctx, master } = bus;
    master.gain.setTargetAtTime(0, ctx.currentTime, 0.022);
    window.clearTimeout(suspendTimer);
    suspendTimer = window.setTimeout(() => {
      if (!enabled || document.hidden) void ctx.suspend();
    }, 190);
  }

  function enable(active: boolean): void {
    enabled = active;
    status.textContent = '';
    button.setAttribute('aria-pressed', String(enabled));
    button.title = enabled ? 'Mute sound (M)' : 'Enable sound (M)';
    if (!enabled || document.hidden) {
      stop();
      return;
    }
    try {
      bus ??= mixer(new AudioContext());
      const { ctx, master } = bus;
      window.clearTimeout(suspendTimer);
      void ctx.resume().catch(unavailable);
      mix();
      master.gain.setTargetAtTime(1, ctx.currentTime, 0.15);
      startMusic();
    } catch (error) {
      unavailable(error);
    }
  }

  function unavailable(error: unknown): void {
    console.warn('Audio unavailable', error);
    enable(false);
    status.textContent = 'Audio unavailable · tap Sound to retry';
  }

  function adjust(): void {
    if (!music.valueAsNumber && !effects.valueAsNumber) return enable(false);
    if (!enabled) return enable(true);
    if (!music.valueAsNumber) status.textContent = '';
    mix();
    startMusic();
  }

  button.addEventListener('click', event => {
    if (event.detail) button.blur();
    if (!enabled && !music.valueAsNumber && !effects.valueAsNumber) {
      for (const input of [music, effects]) {
        input.value = input.defaultValue;
        input.dispatchEvent(new Event('input'));
      }
    } else enable(!enabled);
  });
  document.addEventListener('visibilitychange', () => {
    if (!enabled) return;
    if (document.hidden) stop();
    else enable(true);
  });
  window.addEventListener('pagehide', stop);
  window.addEventListener('pageshow', event => {
    if (event.persisted && enabled && !document.hidden) enable(true);
  });

  function update(...state: Parameters<typeof soundScene>): void {
    if (!bus || !enabled || paused || document.hidden) return;
    bus.fx.update(soundScene(...state));
  }
  return {
    update,
    toggle: () => button.click(),
    pause(value: boolean) {
      paused = value;
      mix();
    },
  };
}
