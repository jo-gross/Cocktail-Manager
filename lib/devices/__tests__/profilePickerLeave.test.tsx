// @vitest-environment jsdom
/**
 * Leaving the profile picker of a bar device: "Continue anonymously" ends a signed-in operator (like the lock button),
 * "Continue as …" keeps it, and without an operator the picker just closes.
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createInstance } from 'i18next';
import { I18nextProvider } from 'react-i18next';
import enDevices from '../../../locales/en/devices.json';
import { UserContext } from '@lib/context/UserContextProvider';
import type { DeviceSessionDto } from '@lib/schemas/devices';

const mocks = vi.hoisted(() => ({ fetchDeviceProfiles: vi.fn() }));
vi.mock('@lib/network/devices', () => ({ fetchDeviceProfiles: mocks.fetchDeviceProfiles }));

import { ProfilePicker } from '@components/devices/ProfilePicker';

let container: HTMLDivElement;
let root: Root;

async function flush() {
  for (let i = 0; i < 6; i++) await act(async () => undefined);
}

function session(operator: { name: string } | null, showPoweredBy?: true): DeviceSessionDto {
  return {
    device: { id: 'd1', name: 'Tresen-Tablet', requireOperator: false },
    workspace: { name: 'Jade Bar', image: '/images/Logo.svg' },
    showPoweredBy,
    operator,
  } as unknown as DeviceSessionDto;
}

async function render(operator: { name: string } | null, showPoweredBy?: true) {
  const i18n = createInstance();
  await i18n.init({ lng: 'en', resources: { en: { devices: enDevices } }, defaultNS: 'devices' });
  const lockOperator = vi.fn().mockResolvedValue(undefined);
  const onClose = vi.fn();
  await act(async () =>
    root.render(
      <I18nextProvider i18n={i18n}>
        {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
        <UserContext.Provider value={{ lockOperator } as any}>
          <ProfilePicker session={session(operator, showPoweredBy)} onClose={onClose} />
        </UserContext.Provider>
      </I18nextProvider>,
    ),
  );
  await flush();
  return { lockOperator, onClose };
}

function button(label: string): HTMLButtonElement {
  const found = [...container.querySelectorAll('button')].find((element) => element.textContent?.includes(label));
  if (!found) throw new Error(`No button "${label}"`);
  return found;
}

beforeEach(() => {
  mocks.fetchDeviceProfiles.mockResolvedValue({ profiles: [], deviceLockedForSeconds: null });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.clearAllMocks();
});

describe('ProfilePicker leave actions', () => {
  it('shows the bar identity independently of the optional product branding', async () => {
    await render(null);
    expect(container.querySelector('header')?.textContent).toContain('Jade Bar');
    expect(container.querySelector('header img')?.getAttribute('src')).toBe('/images/Logo.svg');
    expect(container.querySelector('footer')).toBeNull();

    await render(null, true);
    expect(container.querySelector('footer')?.textContent).toContain('Powered by Cocktail-Manager');
  });

  it('"Continue anonymously" signs the operator out, then closes', async () => {
    const { lockOperator, onClose } = await render({ name: 'Ben' });
    await act(async () => button('Continue anonymously').click());
    await flush();
    expect(lockOperator).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('"Continue as …" keeps the operator', async () => {
    const { lockOperator, onClose } = await render({ name: 'Ben' });
    await act(async () => button('Continue as Ben').click());
    expect(lockOperator).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('without an operator only closes, and offers no "Continue as …"', async () => {
    const { lockOperator, onClose } = await render(null);
    expect(container.textContent).not.toContain('Continue as');
    await act(async () => button('Continue anonymously').click());
    expect(lockOperator).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
