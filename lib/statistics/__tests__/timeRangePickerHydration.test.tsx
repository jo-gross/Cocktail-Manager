// @vitest-environment jsdom
/**
 * "Buchungs-Logs" and "Statistik" are prerendered at build time with the date range of the build day. The browser
 * hydrates that HTML on a later day with today's range; the range text must not take part in hydration, otherwise React
 * reports a text mismatch (#418) and renders the page again on the client.
 */
import React, { act } from 'react';
import { hydrateRoot, type Root } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { createInstance } from 'i18next';
import { I18nextProvider } from 'react-i18next';
import deStatistics from '../../../locales/de/statistics.json';
import { TimeRangePicker, type TimeRange } from '@components/statistics/TimeRangePicker';

const i18n = createInstance();
void i18n.init({ lng: 'de', resources: { de: { statistics: deStatistics } }, interpolation: { escapeValue: false } });

const day = (date: string): TimeRange => ({ startDate: new Date(`${date}T00:00:00`), endDate: new Date(`${date}T23:59:00`), preset: 'today' });

function Picker({ range }: { range: TimeRange }) {
  return (
    <I18nextProvider i18n={i18n}>
      <TimeRangePicker value={range} onChange={() => {}} compact />
    </I18nextProvider>
  );
}

let root: Root | null = null;
let container: HTMLDivElement | null = null;

afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  root = null;
  container = null;
});

describe('TimeRangePicker hydration', () => {
  it('hydrates a page prerendered on another day without a mismatch and then shows the current range', async () => {
    container = document.createElement('div');
    container.innerHTML = renderToString(<Picker range={day('2026-11-23')} />);
    document.body.appendChild(container);
    const errors: unknown[] = [];

    await act(async () => {
      root = hydrateRoot(container!, <Picker range={day('2026-11-28')} />, { onRecoverableError: (error) => errors.push(error) });
    });

    expect(errors).toEqual([]);
    expect(container.textContent).toContain('28.11.2026');
    expect(container.textContent).not.toContain('23.11.2026');
  });
});
