import { describe, expect, it, vi } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createInstance } from 'i18next';
import { I18nextProvider } from 'react-i18next';
import enManage from '../../../locales/en/manage.json';
import enCommon from '../../../locales/en/common.json';
import enEntity from '../../../locales/en/entity.json';
import deManage from '../../../locales/de/manage.json';
import deCommon from '../../../locales/de/common.json';
import deEntity from '../../../locales/de/entity.json';
import type { CardDto } from '@lib/schemas/cards';
import type { StationDto } from '@lib/schemas/stations';
import type { StationDisplayInput } from '@lib/stations/groupDisplay';

vi.mock('@components/cocktails/CocktailRecipeCardItem', () => ({
  default: (props: { cocktailRecipe: string }) => <div data-cocktail={props.cocktailRecipe} />,
}));

import { CardGroupList } from '@components/bar/CardGroupList';
import { useCardGroupDisplay } from '@components/bar/useCardGroupDisplay';

const STATIONS: StationDto[] = [
  { id: 'tresen', name: 'Tresen', color: '#3b82f6', sortOrder: 0, groupCount: 1 },
  { id: 'tiki', name: 'Tiki', color: null, sortOrder: 1, groupCount: 1 },
];

const group = (id: string, groupNumber: number, stationIds: string[]) => ({
  id,
  name: `Group ${id}`,
  groupNumber,
  groupPrice: null,
  stationIds,
  items: [{ cocktail: { id: `cocktail-${id}`, name: `Cocktail ${id}` }, itemNumber: 0, specialPrice: null }],
});

const CARD: CardDto = {
  id: 'card',
  name: 'Card',
  date: null,
  archived: false,
  groupCount: 3,
  itemCount: 3,
  groups: [group('a', 0, []), group('b', 1, ['tresen']), group('c', 2, ['tiki'])],
};

const EXTRAS = { menus: [{ id: 'menu', name: 'Guest menu' }], cocktailIds: ['extra'] };
const ITEM_OPTIONS = {
  showImage: false,
  showTags: false,
  showStatisticActions: false,
  showDescription: false,
  showNotes: false,
  showHistory: false,
  showRating: false,
};

function Harness(props: { card: CardDto; stations: StationDto[]; input: StationDisplayInput; extras?: boolean }) {
  const state = useCardGroupDisplay(props.card, props.stations, props.input);
  return (
    <CardGroupList
      card={props.card}
      guestMenuExtras={props.extras ? (EXTRAS as never) : undefined}
      stations={props.stations}
      state={state}
      lessItems={false}
      itemOptions={ITEM_OPTIONS}
      itemRefs={{ current: {} }}
    />
  );
}

async function render(input: StationDisplayInput, options: { stations?: StationDto[]; extras?: boolean; card?: CardDto; lng?: 'en' | 'de' } = {}) {
  const i18n = createInstance();
  await i18n.init({
    lng: options.lng ?? 'en',
    resources: { en: { manage: enManage, common: enCommon, entity: enEntity }, de: { manage: deManage, common: deCommon, entity: deEntity } },
  });
  return renderToStaticMarkup(
    <I18nextProvider i18n={i18n}>
      <Harness card={options.card ?? CARD} stations={options.stations ?? STATIONS} input={input} extras={options.extras ?? true} />
    </I18nextProvider>,
  );
}

/** Group names in document order with their open state (the content grid is `grid-rows-[1fr]` when open). */
function groupsOf(html: string): Array<[string, 'open' | 'closed']> {
  return html
    .split('<div class="overflow-hidden rounded-lg')
    .slice(1)
    .map((part) => {
      const name = /(Group [abc]|Only on guest menu)/.exec(part)?.[1] ?? '?';
      return [name, part.includes('grid-rows-[1fr]') ? 'open' : 'closed'];
    });
}

const input = (mode: StationDisplayInput['mode'], stationIds: string[], allowShowAll = true): StationDisplayInput => ({ mode, stationIds, allowShowAll });

describe('CardGroupList', () => {
  it('renders the same markup with mode ALL, without a choice and for a bar without stations', async () => {
    const withoutStations = await render(input('ALL', []), { stations: [] });
    expect(groupsOf(withoutStations)).toEqual([
      ['Group a', 'open'],
      ['Group b', 'open'],
      ['Group c', 'open'],
      ['Only on guest menu', 'open'],
    ]);
    // No trace of stations: no marker, no chip, no hint, no button.
    expect(withoutStations).not.toMatch(/data-station-group|border-l-4|role="status"|<button|Tresen|Tiki/);

    expect(await render(input('ALL', ['tresen']))).toBe(withoutStations);
    expect(await render(input('ONLY', []))).toBe(withoutStations);
    expect(await render(input('HIGHLIGHT', ['deleted-station']))).toBe(withoutStations);
    // A stale choice in a bar that has no stations (any more) changes nothing either.
    expect(await render(input('ONLY', ['tresen']), { stations: [] })).toBe(withoutStations);
  });

  it('HIGHLIGHT shows the station groups first, marked and open; the others and the extras group collapsed', async () => {
    const html = await render(input('HIGHLIGHT', ['tiki']));
    expect(groupsOf(html)).toEqual([
      ['Group c', 'open'],
      ['Group a', 'closed'],
      ['Group b', 'closed'],
      ['Only on guest menu', 'closed'],
    ]);
    expect(html.match(/data-station-group="true"/g)).toHaveLength(1);
    expect(html).toContain('aria-label="Station: Tiki"');
    expect(html).not.toContain('role="status"');
  });

  it('marks a group with the colour of its station', async () => {
    const html = await render(input('HIGHLIGHT', ['tresen']));
    // The card keeps its shape and gets a light tint of the station colour (no one-sided border).
    expect(html).toContain('background-color:color-mix(in srgb, #3b82f6 12%, var(--color-base-200))');
    expect(html).not.toContain('border-l-4');
    expect(html).toContain('background-color:#3b82f6;color:#000000');
  });

  it('ONLY shows the station groups and offers "Show all"; the extras group is hidden', async () => {
    const html = await render(input('ONLY', ['tresen', 'tiki']));
    expect(groupsOf(html)).toEqual([
      ['Group b', 'open'],
      ['Group c', 'open'],
    ]);
    expect(html).toContain('1 more group is hidden.');
    expect(html).toContain('>Show all</button>');
    expect(html).not.toContain('Only on guest menu');
  });

  it('ONLY without allowShowAll has no "Show all"', async () => {
    const html = await render(input('ONLY', ['tresen'], false));
    expect(groupsOf(html)).toEqual([['Group b', 'open']]);
    expect(html).toContain('2 more groups are hidden.');
    expect(html).not.toContain('<button');
  });

  it('ONLY without a matching group shows a hint plus "Show all"', async () => {
    const card = { ...CARD, groups: CARD.groups.filter((entry) => entry.id !== 'c') };
    const html = await render(input('ONLY', ['tiki']), { card });
    expect(groupsOf(html)).toEqual([]);
    expect(html).toContain('No group on this card belongs to the chosen station.');
    expect(html).toContain('>Show all</button>');
  });

  it('ONLY without allowShowAll and without a matching group shows the hint only (bar devices)', async () => {
    const card = { ...CARD, groups: CARD.groups.filter((entry) => entry.id !== 'c') };
    const html = await render(input('ONLY', ['tiki'], false), { card });
    expect(groupsOf(html)).toEqual([]);
    expect(html).toContain('No group on this card belongs to the chosen station.');
    expect(html).not.toContain('<button');
    expect(html).not.toContain('Only on guest menu');
  });

  it('formats the group price in the language of the page', async () => {
    const card = { ...CARD, groups: [{ ...group('a', 0, []), groupPrice: 8.5 }] };
    expect(await render(input('ALL', []), { card, lng: 'de', extras: false })).toContain('Group a - Sonderpreis: 8,50 €');
    expect(await render(input('ALL', []), { card, lng: 'en', extras: false })).toContain('Group a - Special price: 8.50 €');
  });

  it('keeps the empty-card message', async () => {
    const card = { ...CARD, groups: [] };
    for (const mode of ['ALL', 'ONLY'] as const) {
      const html = await render(input(mode, ['tiki']), { card, extras: false });
      expect(html).toContain(enEntity.noGroupsOnCard);
      expect(html).not.toContain('role="status"');
    }
  });
});
