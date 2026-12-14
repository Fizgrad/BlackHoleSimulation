const screen = document.querySelector<HTMLElement>('#startup')!;
const label = screen.querySelector<HTMLElement>('#stage')!;
const bar = screen.querySelector('progress')!;
const counter = screen.querySelector<HTMLElement>('#percent')!;
const details = screen.querySelector('details')!;
const log = screen.querySelector<HTMLElement>('#boot-log')!;
const settings = document.querySelector<HTMLElement>('#controls .settings')!;
let lastEvent = performance.now();

function follow() {
  log.scrollTop = log.scrollHeight;
}
details.addEventListener('toggle', () => { if (details.open) follow(); });
export function record(message: string) {
  lastEvent = performance.now();
  const pinned = details.open && log.scrollHeight - log.clientHeight - log.scrollTop < 8;
  const line = document.createElement('div');
  const time = document.createElement('span');
  time.textContent = (lastEvent / 1000).toFixed(2) + 's';
  line.append(time, message);
  log.append(line);
  if (pinned) follow();
}
record(label.textContent!);
const heartbeat = window.setInterval(() => {
  if (performance.now() - lastEvent >= 2000) record('Waiting · ' + label.textContent);
}, 1000);

export function progress(step: number, stage: string): void {
  bar.value = step;
  label.textContent = stage;
  counter.textContent = Math.round(step * 100 / bar.max) + '%';
  record(stage);
}

export async function paint(): Promise<void> {
  await new Promise(requestAnimationFrame);
  await new Promise(requestAnimationFrame);
}

export async function ready() {
  clearInterval(heartbeat);
  progress(bar.max, 'Ready');
  await paint();
  details.open = false;
  settings.append(details);
  screen.remove();
}

export function failed(error: unknown) {
  console.error(error);
  clearInterval(heartbeat);
  record(String(error).split('Source:')[0].slice(0, 1200));
  details.open = true;
  screen.classList.add('failed');
  label.textContent = String(error).split('\n')[0].slice(0, 150);
  counter.hidden = true;
  const retry = screen.querySelector('button')!;
  retry.hidden = false;
  retry.onclick = () => location.reload();
}
