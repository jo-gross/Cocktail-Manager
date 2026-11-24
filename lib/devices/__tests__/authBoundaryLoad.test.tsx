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
 *   sign-in and never mount.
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
let answers: Record<string, () => Response | Promise<Response>>;
let mounts: number;
let rendersWithoutDevice: number;
let container: HTMLDivElement;
let root: Root;
let userContext: React.ContextType<typeof UserContext>;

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
          <DeviceBoundary>
            <Page />
          </DeviceBoundary>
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
  router.replace.mockClear();
  requests = [];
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
    vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.pathname : input.url;
      requests.push(url);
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
});
