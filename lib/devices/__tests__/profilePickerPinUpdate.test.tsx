// @vitest-environment jsdom
/**
 * The profile picker and the 6 digits of MANAGER members: `PIN_UPDATE_REQUIRED` shows its hint and locks the keys of
 * that profile; once the device reloads its profiles (the member set a new PIN under "Mein Bar-Profil", which tells
 * the tablets), the keys work again.
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createInstance, type i18n as I18n } from 'i18next';
import { I18nextProvider } from 'react-i18next';
import enDevices from '../../../locales/en/devices.json';
import { UserContext } from '@lib/context/UserContextProvider';
import { ApiV1RequestError } from '@lib/network/apiV1';
import type { DeviceSessionDto } from '@lib/schemas/devices';

const mocks = vi.hoisted(() => ({ fetchDeviceProfiles: vi.fn() }));
vi.mock('@lib/network/devices', () => ({ fetchDeviceProfiles: mocks.fetchDeviceProfiles }));

import { ProfilePicker } from '@components/devices/ProfilePicker';

let container: HTMLDivElement;
let root: Root;
let i18n: I18n;
const signInOperator = vi.fn();

const session = (version: number) =>
  ({
    device: { id: 'd1', name: 'Tresen-Tablet', requireOperator: false, version },
    workspace: { name: 'Bar' },
    operator: null,
  }) as unknown as DeviceSessionDto;

async function flush() {
  for (let i = 0; i < 6; i++) await act(async () => undefined);
}

async function render(version: number) {
  await act(async () =>
    root.render(
      <I18nextProvider i18n={i18n}>
        {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
        <UserContext.Provider value={{ signInOperator, lockOperator: vi.fn() } as any}>
          <ProfilePicker session={session(version)} onClose={vi.fn()} />
        </UserContext.Provider>
      </I18nextProvider>,
    ),
  );
  await flush();
}

function button(label: string): HTMLButtonElement {
  const found = [...container.querySelectorAll('button')].find((element) => {
    const copy = element.cloneNode(true) as HTMLButtonElement;
    copy.querySelectorAll('[aria-hidden="true"]').forEach((child) => child.remove());
    return copy.textContent?.trim().startsWith(label);
  });
  if (!found) throw new Error(`No button "${label}"`);
  return found;
}

const pinUpdateHint = () => container.querySelector('[data-testid="pin-update-required"]');

beforeEach(async () => {
  i18n = createInstance();
  await i18n.init({ lng: 'en', resources: { en: { devices: enDevices } }, defaultNS: 'devices' });
  mocks.fetchDeviceProfiles.mockResolvedValue({
    profiles: [{ id: 'ulf', name: 'Ulf', color: '#3b82f6', lockedForSeconds: null, hardLocked: false }],
    deviceLockedForSeconds: null,
  });
  signInOperator.mockRejectedValueOnce(new ApiV1RequestError(403, 'PIN_UPDATE_REQUIRED', 'A new PIN is needed', { minPinLength: 6 }));
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.clearAllMocks();
});

describe('ProfilePicker and PIN_UPDATE_REQUIRED', () => {
  it('locks the keys of the profile until the device reloads its profiles', async () => {
    await render(1);
    await act(async () => button('Ulf').click());
    for (const digit of '8642') await act(async () => button(digit).click());
    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Sign in"]')!.click());
    await flush();
    expect(signInOperator).toHaveBeenCalledWith('ulf', '8642');
    expect(pinUpdateHint()).not.toBeNull();
    expect(button('8').disabled).toBe(true);

    // The member set a new PIN: the tablets hear about it and the device answers anew.
    await render(2);
    expect(pinUpdateHint()).toBeNull();
    expect(button('8').disabled).toBe(false);
  });
});
