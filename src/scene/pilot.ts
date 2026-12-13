import type { PilotInput } from './flight';

const flightKeys = new Set([
  'KeyW', 'KeyS', 'KeyA', 'KeyD', 'KeyR', 'KeyF', 'KeyQ', 'KeyE', 'KeyX',
  'ShiftLeft', 'ShiftRight', 'ArrowRight', 'ArrowLeft', 'ArrowUp', 'ArrowDown',
]);

// Keyboard and touch contribute independently. Releasing one finger must
// not cancel another finger's input, or leave a thruster stuck on.
export function createPilot() {
  const keys = new Set<string>();
  const holds = new Map<number, string>();
  const stick = document.querySelector<HTMLElement>('#stick')!;
  const knob = stick.firstElementChild as HTMLElement;
  let finger: number | null = null;
  let x = 0, y = 0;
  function resetStick(): void {
    finger = null;
    x = y = 0;
    knob.style.transform = '';
  }
  function reset(): void {
    keys.clear();
    holds.clear();
    resetStick();
  }
  function move(event: PointerEvent): void {
    if (event.pointerId !== finger) return;
    const { left, top, width } = stick.getBoundingClientRect();
    const radius = width * 0.34;
    const dx = event.clientX - left - width / 2;
    const dy = event.clientY - top - width / 2;
    const size = Math.max(radius, Math.hypot(dx, dy));
    x = dx / size;
    y = -dy / size;
    knob.style.transform = `translate(${x * radius}px, ${-y * radius}px)`;
  }
  stick.addEventListener('pointerdown', event => {
    if (finger !== null) return;
    finger = event.pointerId;
    stick.setPointerCapture(finger);
    move(event);
  });
  stick.addEventListener('pointermove', move);
  stick.addEventListener('lostpointercapture', event => {
    if (event.pointerId === finger) resetStick();
  });
  for (const button of document.querySelectorAll<HTMLButtonElement>('[data-hold]')) {
    button.addEventListener('pointerdown', event => {
      button.setPointerCapture(event.pointerId);
      holds.set(event.pointerId, button.dataset.hold!);
    });
    button.addEventListener('lostpointercapture', e => holds.delete(e.pointerId));
  }
  window.addEventListener('blur', reset);
  document.addEventListener('visibilitychange', reset);
  window.addEventListener('keyup', event => keys.delete(event.code));

  function read(): PilotInput {
    const pressed = (key: string) => {
      if (keys.has(key)) return true;
      for (const held of holds.values()) if (held === key) return true;
      return false;
    };
    const axis = (a: string, b: string) => Number(pressed(a)) - Number(pressed(b));
    return {
      forward: y || axis('KeyW', 'KeyS'), strafe: x || axis('KeyD', 'KeyA'),
      lift: axis('KeyR', 'KeyF'), roll: axis('KeyE', 'KeyQ'),
      yaw: 1.3 * axis('ArrowRight', 'ArrowLeft'), pitch: 1.3 * axis('ArrowUp', 'ArrowDown'),
      brake: pressed('KeyX'), boost: pressed('ShiftLeft') || pressed('ShiftRight'),
    };
  }
  function keydown(event: KeyboardEvent): void {
    if (!flightKeys.has(event.code)) return;
    event.preventDefault();
    keys.add(event.code);
  }
  return { reset, read, keydown };
}
