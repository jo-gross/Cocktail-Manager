// @vitest-environment jsdom
/**
 * "Heutige Buchungen" on a bar device: an operator whose role on the device is MANAGER deletes a booking after a
 * confirmation and then sees the list as the bar has it; anonymous devices and other operators get no delete action.
 */
import React, { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createInstance } from 'i18next';
import { I18nextProvider } from 'react-i18next';
import enDevices from '../../../locales/en/devices.json';
import enEntity from '../../../locales/en/entity.json';
import enErrors from '../../../locales/en/errors.json';
import { UserContext } from '@lib/context/UserContextProvider';
import { ModalContext } from '@lib/context/ModalContextProvider';
import { formatTime } from '@lib/DateUtils';
import type { OwnBookingDto } from '@lib/schemas/statistics';

const mocks = vi.hoisted(() => ({ fetchOwnBookings: vi.fn(), deleteStatisticLog: vi.fn(), success: vi.fn(), alertApiV1Error: vi.fn() }));
vi.mock('@lib/network/devices', () => ({ fetchOwnBookings: mocks.fetchOwnBookings }));
vi.mock('@lib/network/statistics', () => ({ deleteStatisticLog: mocks.deleteStatisticLog }));
vi.mock('@lib/network/apiV1', () => ({ alertApiV1Error: mocks.alertApiV1Error }));
vi.mock('@lib/alertService', () => ({ alertService: { success: mocks.success, error: vi.fn() } }));

import { OwnBookingsModal } from '@components/devices/OwnBookingsModal';

const MOJITO: OwnBookingDto = {
  id: 'b1',
  date: '2026-11-24T20:40:00.000Z',
  actionSource: 'QUEUE',
  cocktail: { id: 'c1', name: 'Mojito' },
  cocktailCard: { id: 'card', name: 'Abendkarte' },
} as OwnBookingDto;
const DAIQUIRI: OwnBookingDto = { ...MOJITO, id: 'b2', date: '2026-11-24T20:45:00.000Z', cocktail: { id: 'c2', name: 'Daiquiri' } } as OwnBookingDto;

/** The modal stack of the app (pages/_app.tsx), so the confirmation opens on top of the list. */
function ModalHost({ children }: { children: React.ReactNode }) {
  const [stack, setStack] = useState<React.ReactNode[]>([]);
  const value = {
    content: stack,
    hideCloseButton: [],
    openModal: (content: React.ReactNode) => setStack((previous) => [...previous, content]),
    closeModal: () => setStack((previous) => previous.slice(0, -1)),
    closeAllModals: () => setStack([]),
  };
  return (
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    <ModalContext.Provider value={value as any}>
      {children}
      {stack.map((content, index) => (
        <div key={index} data-modal={index}>
          {content}
        </div>
      ))}
    </ModalContext.Provider>
  );
}

let container: HTMLDivElement;
let root: Root;

async function flush() {
  for (let i = 0; i < 6; i++) await act(async () => undefined);
}

async function render(operatorRole: 'USER' | 'MANAGER' | null) {
  const i18n = createInstance();
  await i18n.init({ lng: 'en', resources: { en: { devices: enDevices, entity: enEntity, errors: enErrors } }, defaultNS: 'devices' });
  const device = { operator: operatorRole ? { profileId: 'p1', name: 'Max', role: operatorRole } : null };
  await act(async () =>
    root.render(
      <I18nextProvider i18n={i18n}>
        {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
        <UserContext.Provider value={{ device } as any}>
          <ModalHost>
            <OwnBookingsModal workspaceId="ws" />
          </ModalHost>
        </UserContext.Provider>
      </I18nextProvider>,
    ),
  );
  await flush();
}

const deleteButtons = () => [...container.querySelectorAll<HTMLButtonElement>('li[data-booking-id] button')];
const listed = () => [...container.querySelectorAll('li[data-booking-id]')].map((row) => row.getAttribute('data-booking-id'));
const button = (scope: Element, text: string) => [...scope.querySelectorAll('button')].find((candidate) => candidate.textContent?.trim() === text)!;

beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  mocks.fetchOwnBookings.mockReset().mockResolvedValueOnce([DAIQUIRI, MOJITO]).mockResolvedValue([DAIQUIRI]);
  mocks.deleteStatisticLog.mockReset().mockResolvedValue({ count: 1 });
  mocks.success.mockReset();
  mocks.alertApiV1Error.mockReset();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

describe('OwnBookingsModal', () => {
  it('lets a MANAGER operator delete a booking after a confirmation, then shows the list again', async () => {
    await render('MANAGER');
    expect(listed()).toEqual(['b2', 'b1']);
    const mojitoTime = formatTime(new Date(MOJITO.date));
    expect(deleteButtons().map((candidate) => candidate.getAttribute('aria-label'))).toContain(
      enDevices.bookings.delete.replace('{{name}}', 'Mojito').replace('{{time}}', mojitoTime),
    );

    await act(async () => deleteButtons()[1]!.click());
    const confirmation = container.querySelector('[data-modal="0"]')!;
    expect(confirmation.textContent).toContain(`Mojito (${mojitoTime})`);
    expect(mocks.deleteStatisticLog).not.toHaveBeenCalled();

    await act(async () => button(confirmation, enEntity.delete).click());
    await flush();
    expect(mocks.deleteStatisticLog).toHaveBeenCalledWith('ws', 'b1');
    expect(mocks.success).toHaveBeenCalledWith(enEntity.logDeleted);
    expect(mocks.fetchOwnBookings).toHaveBeenCalledTimes(2);
    expect(listed()).toEqual(['b2']);
    expect(container.querySelector('[data-modal]')).toBeNull();
  });

  it('deletes nothing when the confirmation is cancelled', async () => {
    await render('MANAGER');
    await act(async () => deleteButtons()[0]!.click());
    await act(async () => button(container.querySelector('[data-modal="0"]')!, enEntity.abort).click());
    expect(mocks.deleteStatisticLog).not.toHaveBeenCalled();
    expect(listed()).toEqual(['b2', 'b1']);
  });

  it('shows the list without a delete action to anonymous devices and operators below MANAGER', async () => {
    await render(null);
    expect(listed()).toEqual(['b2', 'b1']);
    expect(deleteButtons()).toEqual([]);

    await act(async () => root.unmount());
    root = createRoot(container);
    mocks.fetchOwnBookings.mockResolvedValue([DAIQUIRI, MOJITO]);
    await render('USER');
    expect(listed()).toEqual(['b2', 'b1']);
    expect(deleteButtons()).toEqual([]);
  });
});
