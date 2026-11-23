/**
 * Tells the other tabs of this browser (the same bar device) that its operator changed, so all of them reload the
 * device at once, also when the event stream is not available (browser-safe). The server's `operator` events do the
 * same for changes made elsewhere (lib/events/topics.ts).
 */
const STORAGE_KEY = 'cm.operatorChanged';

export function announceOperatorChange(): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, String(Date.now()));
  } catch {
    // Storage unavailable: the other tabs learn from the event stream or their next request.
  }
}

/** Calls `listener` when another tab of this browser changed the operator. */
export function onOperatorChangeElsewhere(listener: () => void): () => void {
  const onStorage = (event: StorageEvent) => {
    if (event.key === STORAGE_KEY) listener();
  };
  window.addEventListener('storage', onStorage);
  return () => window.removeEventListener('storage', onStorage);
}
