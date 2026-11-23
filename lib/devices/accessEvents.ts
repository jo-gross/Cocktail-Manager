/**
 * Client-side notification of refused requests (401), so device mode notices a revoked or expired device on the next
 * request even without an open event stream. `apiV1Fetch` reports them; `AuthBoundary` listens in device mode and
 * re-checks `GET /api/device`. Pure module.
 */
type Listener = () => void;

const listeners = new Set<Listener>();

export function reportUnauthorized(status: number): void {
  if (status !== 401) return;
  for (const listener of listeners) listener();
}

export function onUnauthorized(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
