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

async function render(props: {
  targets: QueueTargetsDto | null;
  value?: QueueTarget;
  ownDeviceId?: string | null;
  lng?: 'en' | 'de';
  cardChoice?: { checked: boolean; onChoose: () => void };
}) {
  const i18n = createInstance();
  await i18n.init({ lng: props.lng ?? 'en', resources: { en: { order: enOrder }, de: { order: deOrder } }, defaultNS: 'order' });
  const onChange = vi.fn();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() =>
    root!.render(
      <I18nextProvider i18n={i18n}>
        <QueueTargetSelect
          targets={props.targets}
          value={props.value ?? NO_QUEUE_TARGET}
          onChange={onChange}
          ownDeviceId={props.ownDeviceId}
          cardChoice={props.cardChoice}
        />
      </I18nextProvider>,
    ),
  );
  return { onChange, group: container.querySelector('[role="radiogroup"]') as HTMLElement | null };
}

function chips(): HTMLButtonElement[] {
  return [...container!.querySelectorAll<HTMLButtonElement>('[role="radio"]')];
}

describe('QueueTargetSelect', () => {
  it('renders nothing in a bar without stations and active devices, or while the targets are unknown', async () => {
    expect((await render({ targets: { stations: [], devices: [] } })).group).toBeNull();
    expect(container!.innerHTML).toBe('');
    expect((await render({ targets: null })).group).toBeNull();
  });

  it('offers "All", the stations and the devices as radio chips, labelled "For"', async () => {
    const { group } = await render({ targets: TARGETS, value: { kind: 'station', id: 'st-tresen' } });
    const label = container!.querySelector('label')!;
    expect(label.textContent).toBe('For');
    expect(group!.getAttribute('aria-labelledby')).toBe(label.id);
    expect(chips().map((chip) => [chip.dataset.queueTarget, chip.textContent, chip.getAttribute('aria-checked')])).toEqual([
      ['none', 'All', 'false'],
      ['station:st-service', 'Service', 'false'],
      ['station:st-tresen', 'Tresen', 'true'],
      ['device:dev-1', 'Tresen 1', 'false'],
      ['device:dev-2', 'Tresen 2', 'false'],
    ]);
    // Roving tab stop on the chosen chip, like native radio buttons.
    expect(chips().map((chip) => chip.tabIndex)).toEqual([-1, -1, 0, -1, -1]);
  });

  it('fills a chosen station with its colour', async () => {
    await render({ targets: TARGETS, value: { kind: 'station', id: 'st-service' } });
    expect(chips()[1]!.getAttribute('style')).toContain('background-color: rgb(229, 72, 77)');
  });

  it('marks this device', async () => {
    await render({ targets: { stations: [], devices: TARGETS.devices }, ownDeviceId: 'dev-1', lng: 'de' });
    expect(container!.querySelector('label')!.textContent).toBe('Für');
    expect(chips().map((chip) => chip.textContent)).toEqual(['Alle', 'Tresen 1 (dieses Gerät)', 'Tresen 2']);
  });

  it('reports the chosen station, device or "All" by click and by arrow keys', async () => {
    const { onChange } = await render({ targets: TARGETS, value: { kind: 'station', id: 'st-tresen' } });
    act(() => chips()[4]!.click());
    act(() => chips()[1]!.click());
    act(() => chips()[0]!.click());
    act(() => {
      chips()[2]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    });
    act(() => {
      chips()[0]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    });
    expect(onChange.mock.calls.map(([target]) => target)).toEqual([
      { kind: 'device', id: 'dev-2' },
      { kind: 'station', id: 'st-service' },
      NO_QUEUE_TARGET,
      { kind: 'device', id: 'dev-1' },
      { kind: 'device', id: 'dev-2' },
    ]);
  });

  it('offers "As on the card" first in the order view; choosing it reports to the card choice, not as a target', async () => {
    const onChoose = vi.fn();
    const { onChange } = await render({ targets: TARGETS, value: { kind: 'station', id: 'st-tresen' }, cardChoice: { checked: true, onChoose } });
    expect(chips().map((chip) => [chip.dataset.queueTarget, chip.getAttribute('aria-checked')])).toEqual([
      ['card', 'true'],
      ['none', 'false'],
      ['station:st-service', 'false'],
      ['station:st-tresen', 'false'],
      ['device:dev-1', 'false'],
      ['device:dev-2', 'false'],
    ]);
    act(() => chips()[3]!.click());
    act(() => chips()[0]!.click());
    expect(onChange.mock.calls.map(([target]) => target)).toEqual([{ kind: 'station', id: 'st-tresen' }]);
    expect(onChoose).toHaveBeenCalledTimes(1);
  });
});
