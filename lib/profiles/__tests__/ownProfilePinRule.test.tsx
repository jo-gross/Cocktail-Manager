// @vitest-environment jsdom
/**
 * "Mein Bar-Profil" explains the 6-digit rule to MANAGER members, asks for a new PIN when the stored one is too short
 * for the devices, and says when the profile is locked until a manager unlocks it.
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createInstance } from 'i18next';
import { I18nextProvider } from 'react-i18next';
import deProfiles from '../../../locales/de/profiles.json';
import deCommon from '../../../locales/de/common.json';
import { UserContext } from '@lib/context/UserContextProvider';
import { ModalContext } from '@lib/context/ModalContextProvider';
import type { OwnProfileDto } from '@lib/schemas/profiles';

const mocks = vi.hoisted(() => ({ getOwnProfile: vi.fn() }));
vi.mock('@lib/network/profiles', () => ({ getOwnProfile: mocks.getOwnProfile, setOwnProfile: vi.fn(), removeOwnProfile: vi.fn() }));

import { OwnProfileModal } from '@components/profiles/OwnProfileModal';

let container: HTMLDivElement;
let root: Root;

async function render(own: OwnProfileDto, manager: boolean) {
  mocks.getOwnProfile.mockResolvedValue(own);
  const i18n = createInstance();
  await i18n.init({ lng: 'de', resources: { de: { profiles: deProfiles, common: deCommon } }, defaultNS: 'profiles' });
  const user = { user: { name: 'Mia' }, workspace: { name: 'Bar' }, isUserPermitted: () => manager };
  await act(async () =>
    root.render(
      <I18nextProvider i18n={i18n}>
        <ModalContext.Provider value={{ closeModal: vi.fn() } as never}>
          <UserContext.Provider value={user as never}>
            <OwnProfileModal workspaceId="w1" />
          </UserContext.Provider>
        </ModalContext.Provider>
      </I18nextProvider>,
    ),
  );
  for (let i = 0; i < 4; i++) await act(async () => undefined);
}

const profile = (fields: Partial<NonNullable<OwnProfileDto['profile']>>) => ({
  id: 'p1',
  displayName: 'Mia',
  color: '#2563eb',
  archived: false,
  lockedUntil: null,
  hardLocked: false,
  pinUpdateRequired: false,
  ...fields,
});

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.clearAllMocks();
});

describe('"Mein Bar-Profil" PIN rules', () => {
  it('explains the 6 digits to a MANAGER and asks for a new PIN when the stored one is too short', async () => {
    await render({ profile: profile({ pinUpdateRequired: true }), minPinLength: 6 }, true);
    expect(container.querySelector('[data-testid="own-profile-manager-rule"]')?.textContent).toContain('mindestens 6 Ziffern');
    expect(container.textContent).toContain('Deine PIN ist für Manager zu kurz');
  });

  it('shows no rule to a USER member', async () => {
    await render({ profile: profile({}), minPinLength: 4 }, false);
    expect(container.querySelector('[data-testid="own-profile-manager-rule"]')).toBeNull();
    expect(container.textContent).not.toContain('für Manager zu kurz');
  });

  it('says when the profile is locked until a manager unlocks it', async () => {
    await render({ profile: profile({ hardLocked: true }), minPinLength: 4 }, false);
    expect(container.textContent).toContain('gesperrt, bis ein Manager es entsperrt');
  });
});
