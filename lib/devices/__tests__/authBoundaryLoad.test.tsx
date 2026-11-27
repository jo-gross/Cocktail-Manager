// @vitest-environment jsdom
/**
 * The load path of workspace pages (docs/DEVICES.md "Client"), rendered with a real React root:
 * - a browser that was never a bar device requests the workspace at once and shows the page, before the session is
 *   known (as before devices existed);
 * - a browser with the device hint waits for the session and, without one, for `GET /api/device`;
 * - a device whose hint is missing is found after the refused workspace request, without leaving the bar;
 * - operators exist only in device mode: a device that requires one opens the profile picker, persons never load
 *   profiles or operator state;
 * - an answer of `GET /api/device` asked before this tab signed an operator in does not undo the sign-in;
 * - a device that ends (revoked, expired, unpaired) covers its page until the start page is there, so the page never
 *   renders (and loads its bar) without the device;
 * - a MANAGER operator opens the stations of the bar operations, but the devices and profiles ask for a personal
 *   sign-in and never mount;
 * - an operator that ends (lock, or a reloaded device without it) drops the cached answers of the bar, and a lock asks
 *   `GET /api/device` again, so the offline copy holds the device without its operator;
 * - "Gerätemodus verlassen" signs the operator out, pauses the device in this browser and leaves for the start page; a
 *   paused device loads nothing of its bar, the start page offers to continue it while it is active, and a personal
 *   sign-in and sign-out keep the pause.
 */
import React, { act, useContext, useEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createInstance } from 'i18next';
import { I18nextProvider } from 'react-i18next';
import type { DeviceSessionDto } from '@lib/schemas/devices';
import { UserContext } from '@lib/context/UserContextProvider';

const session: { data: { user: { id: string } } | null; isPending: boolean } = { data: null, isPending: true };
vi.mock('@lib/auth-client', () => ({ authClient: { useSession: () => session, signOut: vi.fn(async () => undefined) } }));

const router = {
  pathname: '/workspaces/[workspaceId]',
  query: { workspaceId: 'ws1' } as Record<string, string>,
  isReady: true,
  replace: vi.fn(async () => true),
  push: vi.fn(async () => true),
  events: { on: vi.fn(), off: vi.fn() },
};
vi.mock('next/router', () => ({ useRouter: () => router }));
vi.mock('@lib/i18n/client', () => ({ getActiveLocale: () => 'de', i18n: { on: vi.fn(), off: vi.fn(), t: (key: string) => key } }));
vi.mock('@lib/offline/invalidation', () => ({
  clearOfflineData: vi.fn(async () => undefined),
  clearOperatorCache: vi.fn(async () => undefined),
  invalidateOfflineCacheForMutation: vi.fn(async () => undefined),
}));

const WORKSPACE = { id: 'ws1', name: 'Bar', members: [], settings: {} };
const DEVICE: DeviceSessionDto = {
  device: {
    id: 'dev1',
    name: 'Tresen',
    access: 'bar',
    baseAccess: 'BAR',
    requireOperator: false,
    stationIds: [],
    groupMode: 'ALL',
    allowShowAll: true,
    queueFilter: 'ALL',
    language: null,
    theme: null,
    keepAwake: true,
    expiresAt: '2027-01-01T00:00:00.000Z',
  },
  workspace: { id: 'ws1', name: 'Bar', setupCompletedAt: null, publicSlug: null, settings: {} },
  stations: [],
  plan: { status: 'ACTIVE', devicesIncluded: true },
  operator: null,
  profilesAvailable: false,
};

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

let requests: string[];
/** The same requests as `METHOD url`. */
let calls: string[];
let answers: Record<string, () => Response | Promise<Response>>;
let mounts: number;
let rendersWithoutDevice: number;
let container: HTMLDivElement;
let root: Root;
let userContext: React.ContextType<typeof UserContext>;
/** The context outside DeviceBoundary: also there while the page is covered. */
let boundaryContext: React.ContextType<typeof UserContext>;
/** What DeviceBoundary wraps (the page by default). */
let content: () => React.ReactNode;

function Probe() {
  const context = useContext(UserContext);
  useEffect(() => {
    boundaryContext = context;
  });
  return null;
}

function Page() {
  const context = useContext(UserContext);
  if (!context.device) rendersWithoutDevice++;
  useEffect(() => {
    mounts++;
  }, []);
  useEffect(() => {
    userContext = context;
  });
  return <div>page</div>;
}

async function flush() {
  for (let i = 0; i < 6; i++) await act(async () => undefined);
}

async function render() {
  const { AuthBoundary } = await import('@components/layout/AuthBoundary');
  const { DeviceBoundary } = await import('@components/devices/DeviceBoundary');
  const i18n = createInstance();
  await i18n.init({ lng: 'de', resources: { de: {} } });
  await act(async () =>
    root.render(
      <I18nextProvider i18n={i18n}>
        <AuthBoundary>
          <Probe />
          <DeviceBoundary>{content()}</DeviceBoundary>
        </AuthBoundary>
      </I18nextProvider>,
    ),
  );
  await flush();
}

/** The session hook answers differently from now on (a re-render picks it up). */
async function resolveSession(userId: string | null) {
  session.data = userId ? { user: { id: userId } } : null;
  session.isPending = false;
  await render();
}

beforeEach(() => {
  session.data = null;
  session.isPending = true;
  router.pathname = '/workspaces/[workspaceId]';
  router.query = { workspaceId: 'ws1' };
  router.replace.mockClear();
  router.push.mockClear();
  requests = [];
  calls = [];
  content = () => <Page />;
  mounts = 0;
  rendersWithoutDevice = 0;
  answers = {
    '/api/v1/workspaces/ws1': () => json(200, { data: WORKSPACE }),
    '/api/v1/workspaces/ws1/translations': () => json(200, { data: {} }),
    '/api/users': () => json(200, { data: { id: 'u1', settings: [] } }),
    '/api/device': () => json(200, { data: null }),
    '/api/device/profiles': () =>
      json(200, { data: { profiles: [{ id: 'p1', name: 'Mia', color: '#2d9741', lockedForSeconds: null }], deviceLockedForSeconds: null } }),
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.pathname : input.url;
      requests.push(url);
      calls.push(`${init?.method ?? 'GET'} ${url}`);
      const answer = answers[url];
      if (!answer) throw new Error(`unexpected request ${url}`);
      return answer();
    }),
  );
  window.localStorage.clear();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe('AuthBoundary load path', () => {
  it('requests the workspace at once and shows the page in a browser that was never a device', async () => {
    await render();
    // The session is still loading: the workspace is on its way, the page is mounted, no device check yet.
    expect(requests).toEqual(['/api/v1/workspaces/ws1', '/api/v1/workspaces/ws1/translations']);
    expect(mounts).toBe(1);

    await resolveSession('u1');
    expect(requests.filter((url) => url === '/api/v1/workspaces/ws1')).toHaveLength(1);
    expect(requests).toContain('/api/users');
    expect(requests).not.toContain('/api/device');
    expect(window.localStorage.getItem('cm.deviceHint')).toBeNull();
  });

  it('waits for the session with the device hint, then loads as a person', async () => {
    window.localStorage.setItem('cm.deviceHint', '1');
    await render();
    expect(requests).toEqual([]);
    expect(mounts).toBe(0);

    await resolveSession('u1');
    expect(requests).toContain('/api/v1/workspaces/ws1');
    expect(requests).not.toContain('/api/device');
    // Shown again after the user loaded (AuthBoundary covers the page while `/api/users` runs, as before devices).
    expect(container.textContent).toContain('page');
  });

  it('waits for the device check with the device hint and no session; the device reads its bar from /api/device', async () => {
    window.localStorage.setItem('cm.deviceHint', '1');
    answers['/api/device'] = () => json(200, { data: DEVICE });
    await render();
    await resolveSession(null);
    expect(requests).toEqual(['/api/device', '/api/v1/workspaces/ws1/translations']);
    expect(mounts).toBe(1);
    expect(window.localStorage.getItem('cm.deviceHint')).toBe('1');
  });

  it('clears the hint when the device check answers null, then loads like any other browser', async () => {
    window.localStorage.setItem('cm.deviceHint', '1');
    await render();
    await resolveSession(null);
    expect(window.localStorage.getItem('cm.deviceHint')).toBeNull();
    expect(requests.slice(0, 2)).toEqual(['/api/device', '/api/v1/workspaces/ws1']);
  });

  it('finds a device without its hint after the refused workspace request, without leaving the bar', async () => {
    answers['/api/v1/workspaces/ws1'] = () => json(401, { error: { code: 'UNAUTHENTICATED', message: 'not authenticated' } });
    answers['/api/device'] = () => json(200, { data: DEVICE });
    await render();
    // The person path asked first, was refused and asked the device instead of redirecting.
    expect(requests.slice(0, 2)).toEqual(['/api/v1/workspaces/ws1', '/api/device']);
    expect(router.replace).not.toHaveBeenCalled();
    expect(window.localStorage.getItem('cm.deviceHint')).toBe('1');

    await resolveSession(null);
    // One device check only (the one the refused request started), then the bar of the device.
    expect(requests.filter((url) => url === '/api/device')).toHaveLength(1);
    expect(requests.at(-1)).toBe('/api/v1/workspaces/ws1/translations');
    expect(router.replace).not.toHaveBeenCalled();
  });

  it('shows no errors of the requests a device without its hint made as nobody before it was recognised', async () => {
    const { alertService } = await import('@lib/alertService');
    const shown: string[] = [];
    const subscription = alertService.onAlert().subscribe((alert) => shown.push(alert.message));
    answers['/api/v1/workspaces/ws1'] = () => json(401, { error: { code: 'UNAUTHENTICATED', message: 'not authenticated' } });
    answers['/api/device'] = () => json(200, { data: DEVICE });
    // Like the page's own loads (settings, cards) while it renders as nobody: refused, reported after the grace period.
    alertService.error('not authenticated', 401, 'UNAUTHENTICATED');
    try {
      await render();
      await resolveSession(null);
      expect(userContext.device?.device.id).toBe('dev1');
      await act(async () => new Promise((resolve) => setTimeout(resolve, 500)));
      expect(shown).toEqual([]);
    } finally {
      subscription.unsubscribe();
    }
  });

  it('opens the profile picker on a device that requires an operator; its operator shows in the header', async () => {
    window.localStorage.setItem('cm.deviceHint', '1');
    answers['/api/device'] = () =>
      json(200, { data: { ...DEVICE, device: { ...DEVICE.device, access: 'read', requireOperator: true }, profilesAvailable: true } });
    await render();
    await resolveSession(null);
    expect(requests).toContain('/api/device/profiles');
    expect(container.querySelector('[data-testid="profile-picker"]')?.textContent).toContain('Mia');

    // With an operator the picker stays closed, the header names it and offers the lock.
    container.remove();
    container = document.createElement('div');
    document.body.appendChild(container);
    await act(async () => root.unmount());
    root = createRoot(container);
    requests = [];
    const operator = { profileId: 'p1', name: 'Mia', color: '#2d9741', role: 'USER', attributed: false, autoLockSeconds: 300, lockInSeconds: 300 } as const;
    answers['/api/device'] = () => json(200, { data: { ...DEVICE, operator, profilesAvailable: true } });
    await render();
    expect(requests).not.toContain('/api/device/profiles');
    expect(container.querySelector('[data-testid="profile-picker"]')).toBeNull();
    expect(container.querySelector('[data-testid="operator-chip"]')?.textContent).toBe('Mia');
    expect(container.querySelector('[data-testid="operator-lock"]')).not.toBeNull();
  });

  it('keeps an operator this tab signed in when an older answer of the device arrives after the sign-in', async () => {
    window.localStorage.setItem('cm.deviceHint', '1');
    answers['/api/device'] = () => json(200, { data: { ...DEVICE, profilesAvailable: true } });
    await render();
    await resolveSession(null);
    const chip = () => container.querySelector('[data-testid="operator-chip"]')?.textContent;

    // A check of the device is under way (the `operator` event of the sign-in can start it) when the sign-in answers.
    let answerOld: () => void = () => undefined;
    answers['/api/device'] = () =>
      new Promise<Response>((resolve) => {
        answerOld = () => resolve(json(200, { data: { ...DEVICE, profilesAvailable: true } }));
      });
    let checked: Promise<boolean> = Promise.resolve(false);
    await act(async () => {
      checked = userContext.refreshDevice();
    });
    const operator = { profileId: 'p1', name: 'Mia', color: '#2d9741', role: 'USER', attributed: false, autoLockSeconds: 300, lockInSeconds: 300 } as const;
    const signedIn = { ...DEVICE, operator, profilesAvailable: true };
    answers['/api/device/operator'] = () => json(200, { data: signedIn });
    await act(async () => userContext.signInOperator('p1', '1234'));
    expect(chip()).toBe('Mia');

    // Its answer predates the new cookie: the device is asked again instead of losing the operator.
    requests = [];
    answers['/api/device'] = () => json(200, { data: signedIn });
    await act(async () => {
      answerOld();
      await checked;
    });
    await flush();
    expect(requests).toEqual(['/api/device']);
    expect(chip()).toBe('Mia');
    expect(container.querySelector('[data-testid="profile-picker"]')).toBeNull();
  });

  it('covers the page of a device that ends until the start page is there', async () => {
    window.localStorage.setItem('cm.deviceHint', '1');
    answers['/api/device'] = () => json(200, { data: DEVICE });
    await render();
    await resolveSession(null);
    expect(container.textContent).toContain('page');

    // The device is revoked (its stream or a refused request asks again); the start page takes a moment to load.
    let navigate: (done: boolean) => void = () => undefined;
    router.replace.mockImplementationOnce(() => new Promise<boolean>((resolve) => (navigate = resolve)));
    answers['/api/device'] = () => json(200, { data: null });
    requests = [];
    rendersWithoutDevice = 0;
    await act(async () => {
      await userContext.refreshDevice();
    });
    await flush();
    expect(router.replace).toHaveBeenCalledWith('/');
    // Meanwhile the bar page is covered: it never rendered without its device and loaded nothing as nobody.
    expect(container.textContent).not.toContain('page');
    expect(rendersWithoutDevice).toBe(0);
    expect(requests).toEqual(['/api/device']);
    expect(window.localStorage.getItem('cm.deviceHint')).toBeNull();

    await act(async () => navigate(true));
    await flush();
    expect(container.textContent).toContain('page');
  });

  it('never asks a person for profiles or operators', async () => {
    await render();
    await resolveSession('u1');
    expect(requests.filter((url) => url.startsWith('/api/device'))).toEqual([]);
    expect(container.querySelector('[data-testid="device-mode-bar"]')).toBeNull();
  });

  it('still leaves for the start page when the refused browser is no device either', async () => {
    answers['/api/v1/workspaces/ws1'] = () => json(401, { error: { code: 'UNAUTHENTICATED', message: 'not authenticated' } });
    await render();
    expect(requests.slice(0, 2)).toEqual(['/api/v1/workspaces/ws1', '/api/device']);
    expect(router.replace).toHaveBeenCalledWith('/');
  });
});

describe('DeviceBoundary with a MANAGER operator', () => {
  const operator = { profileId: 'p1', name: 'Mia', color: '#2d9741', role: 'MANAGER', attributed: false, autoLockSeconds: 300, lockInSeconds: 300 } as const;

  async function openAsManagerOperator(page: string) {
    router.pathname = `/workspaces/[workspaceId]/manage/${page}`;
    window.localStorage.setItem('cm.deviceHint', '1');
    answers['/api/device'] = () => json(200, { data: { ...DEVICE, device: { ...DEVICE.device, access: 'manage' }, operator, profilesAvailable: true } });
    await render();
    await resolveSession(null);
    expect(container.querySelector('[data-testid="operator-chip"]')?.textContent).toBe('Mia');
  }

  it.each(['devices', 'profiles'])('asks for a personal sign-in on /manage/%s and never mounts the page', async (page) => {
    await openAsManagerOperator(page);
    expect(container.textContent).toContain('signInRequiredTitle');
    expect(mounts).toBe(0);
  });

  it('opens the stations', async () => {
    await openAsManagerOperator('stations');
    expect(container.textContent).not.toContain('signInRequiredTitle');
    expect(container.textContent).toContain('page');
    expect(mounts).toBe(1);
  });

  it('"Sperren" drops the cached answers of the bar and asks the device again, without the operator', async () => {
    const { clearOperatorCache } = await import('@lib/offline/invalidation');
    vi.mocked(clearOperatorCache).mockClear();
    await openAsManagerOperator('stations');
    answers['/api/device/operator'] = () => json(200, { data: { ...DEVICE, profilesAvailable: true } });
    answers['/api/device'] = () => json(200, { data: { ...DEVICE, profilesAvailable: true } });
    calls = [];
    const lock = container.querySelector<HTMLElement>('[data-testid="operator-lock"]');
    await act(async () => lock!.click());
    await flush();
    expect(calls.slice(0, 2)).toEqual(['DELETE /api/device/operator', 'GET /api/device']);
    expect(clearOperatorCache).toHaveBeenCalledWith('ws1');
    expect(boundaryContext.device?.operator).toBeNull();
    expect(container.textContent).not.toContain('page');
  });

  it('drops the cached answers when a reloaded device has no operator any more (timeout, another tab)', async () => {
    const { clearOperatorCache } = await import('@lib/offline/invalidation');
    vi.mocked(clearOperatorCache).mockClear();
    await openAsManagerOperator('stations');
    expect(clearOperatorCache).not.toHaveBeenCalled();
    answers['/api/device'] = () => json(200, { data: { ...DEVICE, profilesAvailable: true } });
    await act(async () => void boundaryContext.refreshDevice());
    await flush();
    expect(clearOperatorCache).toHaveBeenCalledWith('ws1');
  });
});

describe('Leaving device mode', () => {
  const PAUSE = 'cm.devicePaused';
  const operator = { profileId: 'p1', name: 'Mia', color: '#2d9741', role: 'USER', attributed: false, autoLockSeconds: 300, lockInSeconds: 300 } as const;

  function collectAlerts() {
    const shown: string[] = [];
    return import('@lib/alertService').then(({ alertService }) => {
      const subscription = alertService.onAlert().subscribe((alert) => shown.push(alert.message));
      return { shown, stop: () => subscription.unsubscribe() };
    });
  }

  async function click(testId: string) {
    const element = container.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
    expect(element).not.toBeNull();
    await act(async () => element!.click());
    await flush();
  }

  /** The start page: the page placeholder and the "continue" card. */
  async function onStartPage() {
    const { DeviceResumeCard } = await import('@components/devices/DeviceResumeCard');
    router.pathname = '/';
    router.query = {};
    content = () => (
      <>
        <Page />
        <DeviceResumeCard />
      </>
    );
  }
  const resumeButton = () => container.querySelector<HTMLButtonElement>('[data-testid="device-resume"] button');

  it('signs the operator out first, pauses the device, covers the page and leaves for the start page', async () => {
    const { clearOfflineData } = await import('@lib/offline/invalidation');
    window.localStorage.setItem('cm.deviceHint', '1');
    answers['/api/device'] = () => json(200, { data: { ...DEVICE, operator, profilesAvailable: true } });
    answers['/api/device/operator'] = () => json(200, { data: { ...DEVICE, profilesAvailable: true } });
    await render();
    await resolveSession(null);
    expect(container.querySelector('[data-testid="operator-chip"]')?.textContent).toBe('Mia');

    vi.mocked(clearOfflineData).mockClear();
    calls = [];
    rendersWithoutDevice = 0;
    const alerts = await collectAlerts();
    try {
      await click('device-leave');
      // The lock is the only request: nothing of the bar is loaded afterwards, nothing is unpaired or revoked.
      expect(calls).toEqual(['DELETE /api/device/operator']);
      expect(window.localStorage.getItem(PAUSE)).toBe('dev1');
      expect(window.localStorage.getItem('cm.deviceHint')).toBe('1');
      expect(boundaryContext.device).toBeUndefined();
      expect(boundaryContext.pausedDevice?.device.id).toBe('dev1');
      expect(boundaryContext.pausedDevice?.operator).toBeNull();
      expect(boundaryContext.principal).toBeNull();
      // Covered until the start page is there: never rendered without the device, no profile picker on the way.
      expect(container.textContent).not.toContain('page');
      expect(container.querySelector('[data-testid="profile-picker"]')).toBeNull();
      expect(rendersWithoutDevice).toBe(0);
      expect(router.replace).toHaveBeenCalledWith('/');
      expect(clearOfflineData).toHaveBeenCalled();
      expect(alerts.shown).toContain('mode.left');
    } finally {
      alerts.stop();
    }
  });

  it('leaves without an operator request when nobody is signed in on the device', async () => {
    window.localStorage.setItem('cm.deviceHint', '1');
    answers['/api/device'] = () => json(200, { data: DEVICE });
    await render();
    await resolveSession(null);
    calls = [];
    await click('device-leave');
    expect(calls).toEqual([]);
    expect(window.localStorage.getItem(PAUSE)).toBe('dev1');
    expect(router.replace).toHaveBeenCalledWith('/');
  });

  it('stays in device mode when the operator cannot be signed out', async () => {
    window.localStorage.setItem('cm.deviceHint', '1');
    answers['/api/device'] = () => json(200, { data: { ...DEVICE, operator, profilesAvailable: true } });
    answers['/api/device/operator'] = () => {
      throw new TypeError('Failed to fetch');
    };
    await render();
    await resolveSession(null);
    const alerts = await collectAlerts();
    try {
      await click('device-leave');
      expect(window.localStorage.getItem(PAUSE)).toBeNull();
      expect(boundaryContext.device?.operator?.name).toBe('Mia');
      expect(router.replace).not.toHaveBeenCalled();
      // Errors wait for the unload grace period.
      await act(async () => new Promise((resolve) => setTimeout(resolve, 500)));
      expect(alerts.shown).toContain('mode.leaveFailed');
    } finally {
      alerts.stop();
    }
  });

  it('follows another tab of the browser that left device mode', async () => {
    window.localStorage.setItem('cm.deviceHint', '1');
    answers['/api/device'] = () => json(200, { data: DEVICE });
    await render();
    await resolveSession(null);
    expect(container.textContent).toContain('page');
    requests = [];
    await act(async () => {
      window.localStorage.setItem(PAUSE, 'dev1');
      window.dispatchEvent(new StorageEvent('storage', { key: PAUSE }));
    });
    await flush();
    expect(container.textContent).not.toContain('page');
    expect(router.replace).toHaveBeenCalledWith('/');
    expect(requests).toEqual([]);
  });

  it('loads nothing of the bar of a paused device and leaves workspace pages for the start page', async () => {
    window.localStorage.setItem('cm.deviceHint', '1');
    window.localStorage.setItem(PAUSE, 'dev1');
    answers['/api/device'] = () => json(200, { data: DEVICE });
    await render();
    await resolveSession(null);
    // The device check only: no workspace, no translations, no event stream, no profiles.
    expect(requests).toEqual(['/api/device']);
    expect(mounts).toBe(0);
    expect(router.replace).toHaveBeenCalledWith('/');
    expect(window.localStorage.getItem(PAUSE)).toBe('dev1');
  });

  it('loads a workspace page of a person on a paused device exactly as on any device', async () => {
    window.localStorage.setItem('cm.deviceHint', '1');
    window.localStorage.setItem(PAUSE, 'dev1');
    await render();
    expect(requests).toEqual([]);
    await resolveSession('u1');
    expect(requests).toContain('/api/v1/workspaces/ws1');
    expect(requests).not.toContain('/api/device');
    expect(container.textContent).toContain('page');
    expect(router.replace).not.toHaveBeenCalled();
    expect(window.localStorage.getItem(PAUSE)).toBe('dev1');
  });

  it('shows the start page card for a paused, active device and nothing of device mode', async () => {
    await onStartPage();
    window.localStorage.setItem('cm.deviceHint', '1');
    window.localStorage.setItem(PAUSE, 'dev1');
    answers['/api/device'] = () => json(200, { data: DEVICE });
    await render();
    await resolveSession(null);
    expect(resumeButton()?.textContent).toContain('resume.button');
    expect(container.querySelector('[data-testid="device-mode-bar"]')).toBeNull();
    expect(container.textContent).toContain('page');
    expect(router.replace).not.toHaveBeenCalled();
    expect(requests).toEqual(['/api/device']);
  });

  it('shows no card for a device that is not paused: device mode leads to the bar', async () => {
    await onStartPage();
    window.localStorage.setItem('cm.deviceHint', '1');
    answers['/api/device'] = () => json(200, { data: DEVICE });
    await render();
    await resolveSession(null);
    expect(resumeButton()).toBeNull();
    expect(router.replace).toHaveBeenCalledWith('/workspaces/ws1');
  });

  it('shows no card and clears the pause when the device was revoked or expired meanwhile', async () => {
    await onStartPage();
    window.localStorage.setItem('cm.deviceHint', '1');
    window.localStorage.setItem(PAUSE, 'dev1');
    await render();
    await resolveSession(null);
    expect(resumeButton()).toBeNull();
    expect(window.localStorage.getItem(PAUSE)).toBeNull();
    expect(window.localStorage.getItem('cm.deviceHint')).toBeNull();
    expect(router.replace).not.toHaveBeenCalled();
  });

  it('clears the pause of another device (paired anew) and works as the new device', async () => {
    await onStartPage();
    window.localStorage.setItem('cm.deviceHint', '1');
    window.localStorage.setItem(PAUSE, 'dev0');
    answers['/api/device'] = () => json(200, { data: DEVICE });
    await render();
    await resolveSession(null);
    expect(resumeButton()).toBeNull();
    expect(window.localStorage.getItem(PAUSE)).toBeNull();
    expect(boundaryContext.device?.device.id).toBe('dev1');
  });

  it('shows no card while a person is signed in', async () => {
    await onStartPage();
    window.localStorage.setItem('cm.deviceHint', '1');
    window.localStorage.setItem(PAUSE, 'dev1');
    await render();
    await resolveSession('u1');
    expect(resumeButton()).toBeNull();
    expect(requests).not.toContain('/api/device');
  });

  it('resumes without a code: asks the device again and returns to device mode and its bar', async () => {
    await onStartPage();
    window.localStorage.setItem('cm.deviceHint', '1');
    window.localStorage.setItem(PAUSE, 'dev1');
    answers['/api/device'] = () => json(200, { data: DEVICE });
    await render();
    await resolveSession(null);
    calls = [];
    await act(async () => resumeButton()!.click());
    await flush();
    expect(calls).toEqual(['GET /api/device']);
    expect(window.localStorage.getItem(PAUSE)).toBeNull();
    expect(boundaryContext.device?.device.id).toBe('dev1');
    expect(boundaryContext.device?.operator).toBeNull();
    // The start page leads a device to its bar.
    expect(router.replace).toHaveBeenCalledWith('/workspaces/ws1');
  });

  it('signs out an operator left from before leaving when resuming', async () => {
    await onStartPage();
    window.localStorage.setItem('cm.deviceHint', '1');
    window.localStorage.setItem(PAUSE, 'dev1');
    answers['/api/device'] = () => json(200, { data: { ...DEVICE, operator, profilesAvailable: true } });
    answers['/api/device/operator'] = () => json(200, { data: { ...DEVICE, profilesAvailable: true } });
    await render();
    await resolveSession(null);
    calls = [];
    await act(async () => resumeButton()!.click());
    await flush();
    expect(calls).toEqual(['GET /api/device', 'DELETE /api/device/operator']);
    expect(boundaryContext.device?.operator).toBeNull();
    expect(window.localStorage.getItem(PAUSE)).toBeNull();
  });

  it('drops the card quietly when the device was revoked before resuming', async () => {
    await onStartPage();
    window.localStorage.setItem('cm.deviceHint', '1');
    window.localStorage.setItem(PAUSE, 'dev1');
    answers['/api/device'] = () => json(200, { data: DEVICE });
    await render();
    await resolveSession(null);
    expect(resumeButton()).not.toBeNull();

    answers['/api/device'] = () => json(200, { data: null });
    const alerts = await collectAlerts();
    try {
      await act(async () => resumeButton()!.click());
      await flush();
      expect(resumeButton()).toBeNull();
      expect(window.localStorage.getItem(PAUSE)).toBeNull();
      expect(window.localStorage.getItem('cm.deviceHint')).toBeNull();
      expect(boundaryContext.device).toBeUndefined();
      expect(alerts.shown).toEqual(['resume.gone']);
      expect(router.replace).not.toHaveBeenCalled();
    } finally {
      alerts.stop();
    }
  });

  it('keeps the pause through a personal sign-in and sign-out', async () => {
    await onStartPage();
    window.localStorage.setItem('cm.deviceHint', '1');
    window.localStorage.setItem(PAUSE, 'dev1');
    answers['/api/device'] = () => json(200, { data: DEVICE });
    await render();
    await resolveSession(null);
    expect(resumeButton()).not.toBeNull();

    // The person wins: no card, no device mode.
    await resolveSession('u1');
    expect(boundaryContext.user?.id).toBe('u1');
    expect(resumeButton()).toBeNull();
    expect(boundaryContext.device).toBeUndefined();

    // After the sign-out the device is asked again and stays paused: the card, not the bar.
    requests = [];
    await resolveSession(null);
    expect(requests).toEqual(['/api/device']);
    expect(resumeButton()).not.toBeNull();
    expect(boundaryContext.device).toBeUndefined();
    expect(window.localStorage.getItem(PAUSE)).toBe('dev1');
    expect(router.replace).not.toHaveBeenCalled();
  });
});
