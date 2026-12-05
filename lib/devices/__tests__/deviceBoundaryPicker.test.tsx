// @vitest-environment jsdom
/**
 * The profile picker inside the device shell: "Continue anonymously" signs the operator out and the picker stays
 * closed, although the shell opens it whenever an operator ends; an end the picker did not ask for (timeout, another
 * tab) still opens it.
 */
import React, { act, useEffect, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createInstance } from 'i18next';
import { I18nextProvider } from 'react-i18next';
import enDevices from '../../../locales/en/devices.json';
import { UserContext } from '@lib/context/UserContextProvider';
import type { DeviceSessionDto } from '@lib/schemas/devices';

const mocks = vi.hoisted(() => ({ fetchDeviceProfiles: vi.fn() }));
vi.mock('@lib/network/devices', () => ({ fetchDeviceProfiles: mocks.fetchDeviceProfiles }));
vi.mock('next/router', () => ({ useRouter: () => ({ pathname: '/workspaces/[workspaceId]', query: { workspaceId: 'ws' }, isReady: true, replace: vi.fn() }) }));
vi.mock('@components/devices/DeviceModeBar', () => ({
  DeviceModeBar: ({ onOpenPicker }: { onOpenPicker: () => void }) => (
    <button type="button" onClick={onOpenPicker}>
      open picker
    </button>
  ),
}));
vi.mock('@components/devices/useDeviceEvents', () => ({ useDeviceEvents: () => undefined }));
vi.mock('@components/devices/useOperatorAutoLock', () => ({ useOperatorAutoLock: () => ({ secondsLeft: null, keepWorking: vi.fn() }) }));

import { DeviceBoundary } from '@components/devices/DeviceBoundary';

const BEN = { profileId: 'ben', name: 'Ben', color: '#3b82f6', role: 'USER', attributed: false, autoLockSeconds: 300, lockInSeconds: 300 };

const deviceSession = (operator: typeof BEN | null, baseAccess = 'BAR') =>
  ({
    device: {
      id: 'd1',
      name: 'Tresen-Tablet',
      requireOperator: false,
      access: baseAccess === 'LOCKED' && !operator ? 'locked' : 'bar',
      baseAccess,
      stationIds: [],
    },
    workspace: { id: 'ws', name: 'Bar' },
    plan: { status: 'ACTIVE', devicesIncluded: true },
    operator,
    profilesAvailable: true,
  }) as unknown as DeviceSessionDto;

let container: HTMLDivElement;
let root: Root;
/** Ends the operator from outside the picker (a timeout noticed by a request, another tab). */
let endOperatorElsewhere: () => void;

/** The device context as AuthBoundary keeps it: a lock applies the answer without an operator, then resolves. */
function Shell({ baseAccess }: { baseAccess: string }) {
  const [device, setDevice] = useState<DeviceSessionDto>(deviceSession(BEN, baseAccess));
  useEffect(() => {
    endOperatorElsewhere = () => setDevice(deviceSession(null, baseAccess));
  }, [baseAccess]);
  const lockOperator = async () => {
    await Promise.resolve();
    setDevice(deviceSession(null, baseAccess));
  };
  const refreshDevice = async () => true;
  return (
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    <UserContext.Provider value={{ device, lockOperator, refreshDevice } as any}>
      <DeviceBoundary>
        <main>bar view</main>
      </DeviceBoundary>
    </UserContext.Provider>
  );
}

async function flush() {
  for (let i = 0; i < 6; i++) await act(async () => undefined);
}

async function render(baseAccess = 'BAR') {
  const i18n = createInstance();
  await i18n.init({ lng: 'en', resources: { en: { devices: enDevices } }, defaultNS: 'devices' });
  await act(async () =>
    root.render(
      <I18nextProvider i18n={i18n}>
        <Shell baseAccess={baseAccess} />
      </I18nextProvider>,
    ),
  );
  await flush();
}

const picker = () => container.querySelector('[data-testid="profile-picker"]');

function button(label: string): HTMLButtonElement {
  const found = [...container.querySelectorAll('button')].find((element) => element.textContent?.includes(label));
  if (!found) throw new Error(`No button "${label}"`);
  return found;
}

beforeEach(() => {
  mocks.fetchDeviceProfiles.mockResolvedValue({
    profiles: [{ id: 'ben', name: 'Ben', color: '#3b82f6', lockedForSeconds: null, hardLocked: false }],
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

describe('DeviceBoundary with the profile picker', () => {
  it('"Continue anonymously" signs the operator out and closes the picker for good', async () => {
    await render();
    await act(async () => button('open picker').click());
    await flush();
    expect(picker()).not.toBeNull();

    await act(async () => button('Continue anonymously').click());
    await flush();
    expect(picker()).toBeNull();
    expect(container.textContent).toContain('bar view');
  });

  it('an operator ending elsewhere opens the picker', async () => {
    await render();
    expect(picker()).toBeNull();
    await act(async () => endOperatorElsewhere());
    await flush();
    expect(picker()).not.toBeNull();
  });

  it('unmounts the bar and offers no anonymous or read-only bypass after locking', async () => {
    await render('LOCKED');
    expect(container.textContent).toContain('bar view');
    await act(async () => endOperatorElsewhere());
    await flush();
    expect(picker()).not.toBeNull();
    expect(container.textContent).not.toContain('bar view');
    expect(container.textContent).not.toContain('Continue anonymously');
    expect(container.textContent).not.toContain('View only');
  });
});
