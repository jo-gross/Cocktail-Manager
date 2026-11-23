/**
 * Loading hint "this browser is a paired bar device" (browser-safe, docs/DEVICES.md). Not a secret and not a
 * credential: the server decides access in any case. It only chooses the load path of workspace pages:
 * - with the hint, they wait for the session and, without one, for `GET /api/device`, so a device never sees a page it
 *   may not open;
 * - without it, they load at once, exactly as before bar devices existed. A device whose hint is missing (e.g. cleared
 *   storage) is found by the device check after all and switches to device mode then.
 *
 * Set whenever `GET /api/device` returns a device; cleared whenever device mode ends (unpaired, revoked, expired, or a
 * check answering `null`). Read with `useSyncExternalStore(subscribeDeviceHint, readDeviceHint, () => false)`.
 */
const STORAGE_KEY = 'cm.deviceHint';
/** Same-tab changes (the `storage` event only reaches other tabs). */
const CHANGE_EVENT = 'cm-device-hint';

export function readDeviceHint(): boolean {
  try {
    return typeof window !== 'undefined' && window.localStorage.getItem(STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function writeDeviceHint(paired: boolean): void {
  if (typeof window === 'undefined' || readDeviceHint() === paired) return;
  try {
    if (paired) window.localStorage.setItem(STORAGE_KEY, '1');
    else window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Storage unavailable: without the hint the browser loads like a person's; the device check still finds it.
  }
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

export function subscribeDeviceHint(onChange: () => void): () => void {
  window.addEventListener('storage', onChange);
  window.addEventListener(CHANGE_EVENT, onChange);
  return () => {
    window.removeEventListener('storage', onChange);
    window.removeEventListener(CHANGE_EVENT, onChange);
  };
}
