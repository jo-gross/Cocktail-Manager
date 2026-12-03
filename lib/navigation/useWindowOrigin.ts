import { useSyncExternalStore } from 'react';

const subscribe = () => () => {};

/**
 * `window.location.origin` for rendering absolute links. The server and the hydration pass render `''` (the server
 * has no window), the client re-renders with the origin right after – no hydration mismatch.
 */
export function useWindowOrigin(): string {
  return useSyncExternalStore(
    subscribe,
    () => window.location.origin,
    () => '',
  );
}
