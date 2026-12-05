// @vitest-environment jsdom
/**
 * The profile picker shows a profile locked until a manager unlocks it as such, without a countdown (from the list and
 * from the answer of a PIN entry), and tells a MANAGER member whose PIN is too short to set a new one.
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createInstance } from 'i18next';
import { I18nextProvider } from 'react-i18next';
import deDevices from '../../../locales/de/devices.json';
import { UserContext } from '@lib/context/UserContextProvider';
import { ApiV1RequestError } from '@lib/network/apiV1';
import type { DeviceSessionDto } from '@lib/schemas/devices';

const mocks = vi.hoisted(() => ({ fetchDeviceProfiles: vi.fn() }));
vi.mock('@lib/network/devices', () => ({ fetchDeviceProfiles: mocks.fetchDeviceProfiles }));

import { ProfilePicker } from '@components/devices/ProfilePicker';

let container: HTMLDivElement;
let root: Root;

async function flush() {
  for (let i = 0; i < 6; i++) await act(async () => undefined);
}

const SESSION = { device: { id: 'd1', name: 'Tresen', requireOperator: false }, workspace: { name: 'Bar' }, operator: null } as unknown as DeviceSessionDto;

async function render(signInOperator = vi.fn()) {
  const i18n = createInstance();
  await i18n.init({ lng: 'de', resources: { de: { devices: deDevices } }, defaultNS: 'devices' });
  await act(async () =>
    root.render(
      <I18nextProvider i18n={i18n}>
        <UserContext.Provider value={{ signInOperator, lockOperator: vi.fn() } as never}>
          <ProfilePicker session={SESSION} onClose={vi.fn()} />
        </UserContext.Provider>
      </I18nextProvider>,
    ),
  );
  await flush();
}

const tile = (name: string) => [...container.querySelectorAll('button')].find((button) => button.textContent?.includes(name))!;

async function enterPin(name: string, pin: string) {
  await act(async () => tile(name).click());
  for (const digit of pin) await act(async () => window.dispatchEvent(new KeyboardEvent('keydown', { key: digit })));
  await act(async () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' })));
  await flush();
}

beforeEach(() => {
  mocks.fetchDeviceProfiles.mockResolvedValue({
    profiles: [
      { id: 'p1', name: 'Anna', color: '#2563eb', lockedForSeconds: null, hardLocked: true },
      { id: 'p2', name: 'Chef', color: '#16a34a', lockedForSeconds: null, hardLocked: false },
    ],
    deviceLockedForSeconds: null,
  });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.clearAllMocks();
});

describe('ProfilePicker locks', () => {
  it('shows a hard-locked profile as "Gesperrt – ein Manager muss entsperren", without a countdown, and keeps its pad closed', async () => {
    await render();
    expect(tile('Anna').textContent).toContain('Gesperrt – ein Manager muss entsperren');
    expect(tile('Anna').textContent).not.toMatch(/\d:\d\d/);
    await act(async () => tile('Anna').click());
    expect(container.querySelector('[data-testid="pin-hard-locked"]')?.textContent).toContain('bis ein Manager es unter Verwaltung → Profile entsperrt');
    const digits = [...container.querySelectorAll('[data-testid="pin-pad"] button')].filter((button) => /^\d$/.test(button.textContent ?? ''));
    expect(digits.every((button) => (button as HTMLButtonElement).disabled)).toBe(true);
  });

  it('marks a profile hard-locked when a PIN entry answers so', async () => {
    const signInOperator = vi.fn().mockRejectedValue(new ApiV1RequestError(429, 'PROFILE_LOCKED', 'locked', { retryAfterSeconds: null, hardLocked: true }));
    await render(signInOperator);
    await enterPin('Chef', '1234');
    expect(signInOperator).toHaveBeenCalledWith('p2', '1234');
    expect(container.querySelector('[data-testid="pin-hard-locked"]')).not.toBeNull();
  });

  it('asks a MANAGER member with a too short PIN to set a new one under "Mein Bar-Profil"', async () => {
    const signInOperator = vi.fn().mockRejectedValue(new ApiV1RequestError(403, 'PIN_UPDATE_REQUIRED', 'new PIN', { minPinLength: 6 }));
    await render(signInOperator);
    await enterPin('Chef', '1234');
    const hint = container.querySelector('[data-testid="pin-update-required"]')?.textContent ?? '';
    expect(hint).toContain('mindestens 6 Ziffern');
    expect(hint).toContain('Mein Bar-Profil');
  });
});
