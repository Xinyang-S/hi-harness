import { open as openEvents } from './events.mjs';

export async function open(settings, worker) {
  let current = await openEvents(settings, worker);
  return {
    initial: current,
    async reopen() {
      await current.close();
      current = undefined;
      current = await openEvents(settings, worker);
      return current;
    },
    close: () => current?.close(),
  };
}
