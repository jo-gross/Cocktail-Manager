import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { createInstance } from 'i18next';
import { I18nextProvider } from 'react-i18next';
import enManage from '../../../locales/en/manage.json';
import enNav from '../../../locales/en/nav.json';
import enEntity from '../../../locales/en/entity.json';
import enCommon from '../../../locales/en/common.json';
import type { QueueActorDto, QueueItemDto } from '@lib/schemas/queue';
import type { QueueGrouping } from '@lib/queue/view';
import type { QueueViewState } from '@components/queue/useQueueView';

vi.mock('next/router', () => ({ useRouter: () => ({ query: {}, push: vi.fn(), replace: vi.fn() }) }));

import { QueuePanel } from '@components/queue/QueuePanel';

const tablet: QueueActorDto = { kind: 'device', id: 'tablet', name: 'Tresen-Tablet', color: '#1d4ed8' };

function item(id: string, cocktail: string, origin: QueueActorDto | null, minute: number): QueueItemDto {
  const createdAt = `2026-11-24T10:0${minute}:00.000Z`;
  return {
    id,
    cocktail: { id: cocktail.toLowerCase(), name: cocktail },
    notes: null,
    inProgress: false,
    createdAt,
    origin,
    inProgressBy: null,
    inProgressAt: null,
  };
}

async function render(grouping: QueueGrouping) {
  const i18n = createInstance();
  await i18n.init({ lng: 'en', resources: { en: { manage: enManage, nav: enNav, entity: enEntity, common: enCommon } }, defaultNS: 'manage' });
  const view: QueueViewState = {
    filter: 'ALL',
    grouping,
    showFastQueueCheck: false,
    self: null,
    stationIds: [],
    setFilter: vi.fn(),
    setGrouping: vi.fn(),
    toggleFastQueueCheck: vi.fn(),
  };
  // An entry from before the upgrade (or added with the master key) and one of a bar device.
  const items = [item('a', 'Mojito', null, 1), item('b', 'Daiquiri', tablet, 2)];
  return renderToStaticMarkup(
    <I18nextProvider i18n={i18n}>
      <QueuePanel workspaceId="ws" items={items} view={view} refresh={vi.fn()} />
    </I18nextProvider>,
  );
}

const unknownBadges = (html: string) => html.split(`>${enManage.overview.queueUnknownOrigin}<`).length - 1;
const deviceBadges = (html: string) => html.split('data-actor-kind="device"').length - 1;

describe('QueuePanel origin badges', () => {
  it('shows the badge of a known origin and none on a row of unknown origin', async () => {
    const html = await render('NONE');
    expect(deviceBadges(html)).toBe(1);
    expect(html).toContain('Tresen-Tablet');
    expect(unknownBadges(html)).toBe(0);
  });

  it('names unknown origins only as the section heading when grouping by origin', async () => {
    const html = await render('ORIGIN');
    // The tablet heads its section and marks its row; the unknown origin only heads its section.
    expect(deviceBadges(html)).toBe(2);
    expect(unknownBadges(html)).toBe(1);
  });
});
