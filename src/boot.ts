import { ready, failed } from './startup';

async function start() {
  await import('./main');
  await ready();
}

void start().catch(failed);
