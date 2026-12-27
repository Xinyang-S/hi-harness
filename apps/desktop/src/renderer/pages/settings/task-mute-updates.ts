import type { OutputSettings } from '@hi-harness/contracts';
import { desktopIdentity } from '../../host/account-client.js';

// A task sheet can remain mounted behind Output rules. Keep both controls current
// when either one saves without changing unrelated edits in the other view.
type Listener = (settings: OutputSettings) => void;
const listeners = new Set<Listener>();
export function watchTaskMutes(notify: Listener) {
  const identity = desktopIdentity();
  const listener: Listener = (settings) => {
    if (desktopIdentity() === identity) notify(settings);
  };
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function publishTaskMutes(settings: OutputSettings) {
  for (const notify of listeners) notify(settings);
}
