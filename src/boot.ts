import { paint, ready, failed } from './startup';

async function start() {
  await paint();
  await import('./main');
  await ready();
}

void start().catch(failed);
