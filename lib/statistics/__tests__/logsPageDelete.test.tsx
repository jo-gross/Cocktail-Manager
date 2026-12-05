// @vitest-environment jsdom
/**
 * "Buchungs-Logs": deleting a booking asks first with the app's delete confirmation (like "Heutige Buchungen" on a bar
 * device), deletes only after "Delete" and loads the list again; cancelling deletes nothing.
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
import { formatDateTime } from '@lib/DateUtils';
import type { CocktailStatisticItemDto } from '@lib/schemas/statistics';

const mocks = vi.hoisted(() => ({ fetchStatisticLogsSafe: vi.fn(), deleteStatisticLog: vi.fn(), success: vi.fn(), alertApiV1Error: vi.fn() }));
vi.mock('next/router', () => ({ useRouter: () => ({ query: { workspaceId: 'ws' } }) }));
vi.mock('@lib/network/statistics', () => ({ fetchStatisticLogsSafe: mocks.fetchStatisticLogsSafe, deleteStatisticLog: mocks.deleteStatisticLog }));
vi.mock('@lib/network/workspaces', () => ({ fetchWorkspaceSettingsSafe: vi.fn() }));
vi.mock('@lib/network/apiV1', () => ({ alertApiV1Error: mocks.alertApiV1Error }));
vi.mock('@lib/alertService', () => ({ alertService: { success: mocks.success, error: vi.fn() } }));
vi.mock('@components/layout/ManageEntityLayout', () => ({ ManageEntityLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
vi.mock('@components/statistics/TimeRangePicker', () => ({ TimeRangePicker: () => null }));

import LogsPage from '../../../pages/workspaces/[workspaceId]/manage/logs/index';

const MOJITO = {
  id: 'b1',
  date: '2026-11-24T20:40:00.000Z',
  actionSource: 'CARD',
  cocktail: { id: 'c1', name: 'Mojito' },
  cocktailCard: { id: 'card', name: 'Abendkarte' },
  user: { id: 'u1', name: 'Anna' },
} as CocktailStatisticItemDto;

/** The modal stack of the app (pages/_app.tsx), so the confirmation opens on top of the page. */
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

async function render() {
  const i18n = createInstance();
  await i18n.init({ lng: 'en', resources: { en: { devices: enDevices, entity: enEntity, errors: enErrors } }, defaultNS: 'entity' });
  await act(async () =>
    root.render(
      <I18nextProvider i18n={i18n}>
        {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
        <UserContext.Provider value={{ isUserPermitted: () => true } as any}>
          <ModalHost>
            <LogsPage />
          </ModalHost>
        </UserContext.Provider>
      </I18nextProvider>,
    ),
  );
  await flush();
}

const mojitoTime = () => formatDateTime(new Date(MOJITO.date));
/** The only button of the booking's row. */
const deleteButton = () => [...container.querySelectorAll('tbody tr')].find((row) => row.textContent?.includes('Mojito'))!.querySelector('button')!;
const button = (scope: Element, text: string) => [...scope.querySelectorAll('button')].find((candidate) => candidate.textContent?.trim() === text)!;

beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  mocks.fetchStatisticLogsSafe.mockReset().mockImplementation((_workspaceId, _query, setItems, setPagination, setLoading) => {
    setItems([MOJITO]);
    setPagination({ total: 1, list_total: 1, page: 1, totalPages: 1 });
    setLoading(false);
  });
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

describe('LogsPage: deleting a booking', () => {
  it('asks first, deletes after the confirmation and loads the list again', async () => {
    await render();
    const loads = mocks.fetchStatisticLogsSafe.mock.calls.length;

    await act(async () => deleteButton().click());
    const confirmation = container.querySelector('[data-modal="0"]')!;
    expect(confirmation).not.toBeNull();
    expect(confirmation.textContent).toContain(`Mojito (${mojitoTime()})`);
    expect(mocks.deleteStatisticLog).not.toHaveBeenCalled();

    await act(async () => button(confirmation, enEntity.delete).click());
    await flush();
    expect(mocks.deleteStatisticLog).toHaveBeenCalledWith('ws', 'b1');
    expect(mocks.success).toHaveBeenCalledWith(enEntity.logDeleted);
    expect(mocks.fetchStatisticLogsSafe.mock.calls.length).toBe(loads + 1);
    expect(container.querySelector('[data-modal]')).toBeNull();
  });

  it('names the booking for screen readers on its icon-only delete button', async () => {
    await render();
    expect(deleteButton().getAttribute('aria-label')).toBe(enDevices.bookings.delete.replace('{{name}}', 'Mojito').replace('{{time}}', mojitoTime()));
  });

  it('deletes nothing when the confirmation is cancelled', async () => {
    await render();
    await act(async () => deleteButton().click());
    await act(async () => button(container.querySelector('[data-modal="0"]')!, enEntity.abort).click());
    expect(mocks.deleteStatisticLog).not.toHaveBeenCalled();
    expect(container.querySelector('[data-modal]')).toBeNull();
  });

  it('reports a failed deletion and still loads the list again', async () => {
    mocks.deleteStatisticLog.mockRejectedValue(new Error('gone'));
    await render();
    const loads = mocks.fetchStatisticLogsSafe.mock.calls.length;
    await act(async () => deleteButton().click());
    await act(async () => button(container.querySelector('[data-modal="0"]')!, enEntity.delete).click());
    await flush();
    expect(mocks.alertApiV1Error).toHaveBeenCalledWith(expect.any(Error), enErrors.deleteLog);
    expect(mocks.success).not.toHaveBeenCalled();
    expect(mocks.fetchStatisticLogsSafe.mock.calls.length).toBe(loads + 1);
  });
});
