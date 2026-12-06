// @vitest-environment jsdom
/**
 * The "⋮" button of every row of the guest menu list names its menu ("Weitere Aktionen für Abendkarte"), so screen
 * readers tell the buttons of the list apart (like `ManageColumn`).
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createInstance } from 'i18next';
import { I18nextProvider } from 'react-i18next';
import deCommon from '../../../locales/de/common.json';
import deGuestMenu from '../../../locales/de/guestMenu.json';
import enCommon from '../../../locales/en/common.json';
import enGuestMenu from '../../../locales/en/guestMenu.json';
import type { GuestMenuSummaryDto } from '@lib/schemas/guestMenus';

const menu = (id: string, name: string, priority: number) => ({
  id,
  name,
  slug: id,
  enabled: true,
  isDefault: priority === 0,
  priority,
  validFrom: null,
  validTo: null,
  weekdays: [],
  timeFrom: null,
  timeTo: null,
  inactiveBehavior: 'HIDE',
  sourceMode: 'CARD',
  sourceCardId: null,
  locales: [],
  isPublished: true,
  publishedAt: '2026-11-01T10:00:00.000Z',
  hasUnpublishedChanges: false,
  previewToken: null,
  publicPath: `/m/bar/${id}`,
  hasAccessCode: false,
  validity: { valid: true, reason: null },
  isActive: priority === 0,
  createdAt: '2026-11-01T10:00:00.000Z',
  updatedAt: '2026-11-01T10:00:00.000Z',
});
const MENUS = [menu('m1', 'Abendkarte', 0), menu('m2', 'Brunch', 1)] as unknown as GuestMenuSummaryDto[];

vi.mock('next/router', () => ({ useRouter: () => ({ query: { workspaceId: 'ws' }, push: vi.fn(), replace: vi.fn() }) }));
vi.mock('@middleware/ui/withPagePermission', () => ({ withPagePermission: (_roles: unknown, page: unknown) => page }));
vi.mock('@components/layout/ManageEntityLayout', () => ({ ManageEntityLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
vi.mock('@components/guest-menu/manage/ScheduleTimeline', () => ({ MENU_COLORS: ['#000'], ScheduleTimeline: () => null }));
vi.mock('@lib/network/guestMenus', () => ({
  getGuestMenus: vi.fn(async () => MENUS),
  deleteGuestMenu: vi.fn(),
  duplicateGuestMenu: vi.fn(),
  getGuestMenuQrUrl: vi.fn(() => '/qr.svg'),
  reorderGuestMenus: vi.fn(),
  updateGuestMenu: vi.fn(),
}));
vi.mock('@lib/network/workspaces', () => ({ fetchWorkspaceSettingsSafe: vi.fn(async () => ({})) }));
vi.mock('@lib/network/apiV1', () => ({ alertApiV1Error: vi.fn() }));

import GuestMenusPage from '../../../pages/workspaces/[workspaceId]/manage/guest-menus/index';
import { UserContext } from '@lib/context/UserContextProvider';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

async function renderPage(language: 'de' | 'en') {
  const i18n = createInstance();
  await i18n.init({
    lng: language,
    resources: { de: { common: deCommon, guestMenu: deGuestMenu }, en: { common: enCommon, guestMenu: enGuestMenu } },
    defaultNS: 'common',
  });
  const context = { isUserPermitted: () => true, workspace: { id: 'ws', settings: {} } };
  await act(async () => {
    root.render(
      <I18nextProvider i18n={i18n}>
        <UserContext.Provider value={context as never}>
          <GuestMenusPage />
        </UserContext.Provider>
      </I18nextProvider>,
    );
  });
}

/** The `aria-label`s of the "⋮" buttons: icon-only buttons that open a dropdown menu. */
function ellipsisLabels(): string[] {
  return [...container.querySelectorAll('button[aria-label]')]
    .filter((button) => button.textContent === '' && button.nextElementSibling?.querySelector('ul') != null)
    .map((button) => button.getAttribute('aria-label') ?? '');
}

describe('guest menu list "⋮" buttons', () => {
  it.each([
    ['de', ['Weitere Aktionen für Abendkarte', 'Weitere Aktionen für Brunch']],
    ['en', ['More actions for Abendkarte', 'More actions for Brunch']],
  ] as const)('name their menu (%s)', async (language, labels) => {
    await renderPage(language);
    expect(ellipsisLabels()).toEqual(labels);
  });
});
