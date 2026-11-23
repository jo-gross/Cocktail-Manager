/**
 * Client-side notification of refused requests (401) and of ended operators, so device mode notices a revoked or
 * expired device, or an operator whose session ended (locked elsewhere, timed out, PIN reset), on the next request even
 * without an open event stream. `apiV1Fetch` reports them; `AuthBoundary` listens in device mode and re-checks
 * `GET /api/device`. Pure module.
 */
type Listener = () => void;

const listeners = new Set<Listener>();
const operatorListeners = new Set<Listener>();

/** Response header of a device request whose operator session is over (lib/devices/operatorCookie.ts). */
const OPERATOR_HEADER = 'X-CM-Operator';

export function reportUnauthorized(status: number): void {
  if (status !== 401) return;
  for (const listener of listeners) listener();
}

export function onUnauthorized(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Reports an answer that says the operator of this device ended (`X-CM-Operator: ended`). */
export function reportOperatorEnded(headers: Pick<Headers, 'get'> | undefined): void {
  if (headers?.get?.(OPERATOR_HEADER) !== 'ended') return;
  for (const listener of operatorListeners) listener();
}

export function onOperatorEnded(listener: Listener): () => void {
  operatorListeners.add(listener);
  return () => operatorListeners.delete(listener);
}
