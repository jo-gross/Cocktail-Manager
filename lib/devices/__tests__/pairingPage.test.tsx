// @vitest-environment jsdom
/**
 * `/geraet`: the code of a QR code (fragment, or the query of codes printed before) fills the form and leaves the
 * address bar, the history entry and the router at once; another code scanned in the same tab (only the fragment
 * changes) fills the form again.
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createInstance } from 'i18next';
import { I18nextProvider } from 'react-i18next';
import enDevices from '../../../locales/en/devices.json';
import { UserContext } from '@lib/context/UserContextProvider';

const mocks = vi.hoisted(() => {
  const listeners = new Set<(url: string) => void>();
  return {
    replace: vi.fn(),
    listeners,
    router: {
      isReady: true,
      query: {},
      replace: (...args: unknown[]) => mocks.replace(...args),
      events: {
        on: (_event: string, listener: (url: string) => void) => listeners.add(listener),
        off: (_event: string, listener: (url: string) => void) => listeners.delete(listener),
      },
    },
  };
});
vi.mock('next/router', () => ({ useRouter: () => mocks.router }));
vi.mock('@components/devices/DevicePairForm', () => ({
  DevicePairForm: ({ initialCode }: { initialCode: string }) => <input data-testid="code" readOnly value={initialCode} />,
}));
vi.mock('@components/devices/DeviceResumeCard', () => ({ DeviceResumeCard: () => null }));

import DevicePairingPage from '../../../pages/geraet';

let container: HTMLDivElement;
let root: Root;

async function render(address: string) {
  window.history.replaceState({ __N: true, url: address, as: address }, '', address);
  const i18n = createInstance();
  await i18n.init({ lng: 'en', resources: { en: { devices: enDevices } }, defaultNS: 'devices' });
  await act(async () =>
    root.render(
      <I18nextProvider i18n={i18n}>
        {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
        <UserContext.Provider value={{} as any}>
          <DevicePairingPage />
        </UserContext.Provider>
      </I18nextProvider>,
    ),
  );
}

const field = () => container.querySelector<HTMLInputElement>('[data-testid="code"]')?.value;
const address = () => `${window.location.pathname}${window.location.search}${window.location.hash}`;

beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  mocks.replace.mockReset().mockResolvedValue(true);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

/** A route change of the app (`routeChangeStart`). */
const routeChangeStart = (url: string) => mocks.listeners.forEach((listener) => listener(url));

afterEach(async () => {
  // Leaving the page forgets the code taken in this page load.
  routeChangeStart('/');
  await act(async () => root.unmount());
  container.remove();
});

describe('/geraet', () => {
  it('takes the code from the fragment and removes it from the address, the history entry and the router', async () => {
    await render('/geraet#code=K7Q2-M9XD');
    expect(field()).toBe('K7Q2-M9XD');
    expect(container.textContent).toContain(enDevices.pair.fromQr);
    expect(address()).toBe('/geraet');
    expect(window.history.state).toMatchObject({ __N: true, url: '/geraet', as: '/geraet' });
    expect(mocks.replace).toHaveBeenCalledWith('/geraet', undefined, { shallow: true, scroll: false });
  });

  it('still takes the code from the query of older QR codes', async () => {
    await render('/geraet?code=K7Q2-M9XD');
    expect(field()).toBe('K7Q2-M9XD');
    expect(address()).toBe('/geraet');
  });

  it('fills the form again when another code arrives in the fragment', async () => {
    await render('/geraet#code=K7Q2-M9XD');
    await act(async () => {
      window.history.replaceState(window.history.state, '', '/geraet#code=AAAA-BBBB');
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });
    expect(field()).toBe('AAAA-BBBB');
    expect(address()).toBe('/geraet');
  });

  it('keeps the code when the page mounts again while the session loads (the address no longer has it)', async () => {
    await render('/geraet#code=K7Q2-M9XD');
    await act(async () => root.unmount());
    root = createRoot(container);
    await render('/geraet');
    expect(field()).toBe('K7Q2-M9XD');
  });

  it('forgets the code after leaving the page', async () => {
    await render('/geraet#code=K7Q2-M9XD');
    routeChangeStart('/geraet');
    await act(async () => root.unmount());
    root = createRoot(container);
    await render('/geraet');
    expect(field()).toBe('K7Q2-M9XD');
    routeChangeStart('/workspaces/ws1');
    await act(async () => root.unmount());
    root = createRoot(container);
    await render('/geraet');
    expect(field()).toBe('');
  });

  it('opens with an empty form and leaves the address alone without a code', async () => {
    await render('/geraet');
    expect(field()).toBe('');
    expect(container.textContent).not.toContain(enDevices.pair.fromQr);
    expect(mocks.replace).not.toHaveBeenCalled();
  });
});
