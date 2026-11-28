import { useSyncExternalStore } from 'react';

const subscribe = () => () => {};

/**
 * `false` in the server render (and the static prerender of the build) and while the browser hydrates it, `true` right
 * after. For text that depends on the moment of rendering (today's date range, "now"): rendered only once hydrated, it
 * cannot differ from the prerendered HTML, which holds the build day (React error #418).
 */
export function useHydrated(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
}
