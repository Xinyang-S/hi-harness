import { open as openKeyword } from './keyword.mjs';

export async function open(fixture, worker) {
  const start = () => openKeyword({ notes: [] }, worker);
  let active = await start();
  return {
    fixture,
    initial: active,
    async reopen() {
      const previous = active;
      active = undefined;
      await previous.close();
      active = await start();
      return active;
    },
    close: () => active?.close(),
  };
}
