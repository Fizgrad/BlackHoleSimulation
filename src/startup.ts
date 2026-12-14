const screen = document.querySelector<HTMLElement>('#startup')!;
const label = screen.querySelector<HTMLElement>('#stage')!;
const bar = screen.querySelector('progress')!;
const counter = screen.querySelector<HTMLElement>('#percent')!;

export function progress(step: number, stage: string): void {
  bar.value = step;
  label.textContent = stage;
  counter.textContent = Math.round(step * 100 / bar.max) + '%';
}

export async function paint(): Promise<void> {
  await new Promise(requestAnimationFrame);
  await new Promise(requestAnimationFrame);
}

export async function ready() {
  progress(bar.max, 'Ready');
  await paint();
  screen.remove();
}

export function failed(error: unknown) {
  console.error(error);
  label.textContent = String(error).split('\n')[0].slice(0, 150);
  counter.hidden = true;
  const retry = screen.querySelector('button')!;
  retry.hidden = false;
  retry.onclick = () => location.reload();
}
