// @vitest-environment jsdom
/**
 * The "Für" select of the order view and the add dialog: nothing in a bar without stations and active devices, else
 * "Alle", the stations and the devices in their groups, with this device marked.
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { createInstance } from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { afterEach, describe, expect, it, vi } from 'vitest';
import enOrder from '../../../locales/en/order.json';
import deOrder from '../../../locales/de/order.json';
import type { QueueTargetsDto } from '@lib/schemas/queue';
import { NO_QUEUE_TARGET, type QueueTarget } from '@lib/queue/target';
import { QueueTargetSelect } from '@components/queue/QueueTargetSelect';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const TARGETS: QueueTargetsDto = {
  stations: [
    { id: 'st-service', name: 'Service', color: '#e5484d' },
    { id: 'st-tresen', name: 'Tresen', color: null },
  ],
  devices: [
    { id: 'dev-1', name: 'Tresen 1' },
    { id: 'dev-2', name: 'Tresen 2' },
  ],
};

let root: Root | null = null;
let container: HTMLDivElement | null = null;

afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  root = null;
  container = null;
});

async function render(props: { targets: QueueTargetsDto | null; value?: QueueTarget; ownDeviceId?: string | null; lng?: 'en' | 'de' }) {
  const i18n = createInstance();
  await i18n.init({ lng: props.lng ?? 'en', resources: { en: { order: enOrder }, de: { order: deOrder } }, defaultNS: 'order' });
  const onChange = vi.fn();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() =>
    root!.render(
      <I18nextProvider i18n={i18n}>
        <QueueTargetSelect targets={props.targets} value={props.value ?? NO_QUEUE_TARGET} onChange={onChange} ownDeviceId={props.ownDeviceId} />
      </I18nextProvider>,
    ),
  );
  return { onChange, select: container.querySelector('select') };
}

function choose(select: HTMLSelectElement, value: string) {
  act(() => {
    select.value = value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

describe('QueueTargetSelect', () => {
  it('renders nothing in a bar without stations and active devices, or while the targets are unknown', async () => {
    expect((await render({ targets: { stations: [], devices: [] } })).select).toBeNull();
    expect(container!.innerHTML).toBe('');
    expect((await render({ targets: null })).select).toBeNull();
  });

  it('offers "All", the stations and the devices in their groups, labelled "For"', async () => {
    const { select } = await render({ targets: TARGETS, value: { kind: 'station', id: 'st-tresen' } });
    const label = container!.querySelector('label')!;
    expect(label.textContent).toBe('For');
    expect(label.htmlFor).toBe(select!.id);
    expect([...select!.querySelectorAll('optgroup')].map((group) => group.label)).toEqual(['Stations', 'Devices']);
    expect([...select!.options].map((option) => [option.value, option.textContent])).toEqual([
      ['none', 'All'],
      ['station:st-service', 'Service'],
      ['station:st-tresen', 'Tresen'],
      ['device:dev-1', 'Tresen 1'],
      ['device:dev-2', 'Tresen 2'],
    ]);
    expect(select!.value).toBe('station:st-tresen');
  });

  it('marks this device and leaves out an empty group', async () => {
    const { select } = await render({ targets: { stations: [], devices: TARGETS.devices }, ownDeviceId: 'dev-1', lng: 'de' });
    expect(container!.querySelector('label')!.textContent).toBe('Für');
    expect([...select!.querySelectorAll('optgroup')].map((group) => group.label)).toEqual(['Geräte']);
    expect([...select!.options].map((option) => option.textContent)).toEqual(['Alle', 'Tresen 1 (dieses Gerät)', 'Tresen 2']);
  });

  it('reports the chosen station, device or "All"', async () => {
    const { select, onChange } = await render({ targets: TARGETS, value: { kind: 'station', id: 'st-tresen' } });
    choose(select!, 'device:dev-2');
    choose(select!, 'station:st-service');
    choose(select!, 'none');
    expect(onChange.mock.calls.map(([target]) => target)).toEqual([{ kind: 'device', id: 'dev-2' }, { kind: 'station', id: 'st-service' }, NO_QUEUE_TARGET]);
  });
});
