/**
 * The icon-only "⋮" buttons that open a menu of further actions carry a translated accessible name; rows and card
 * items name their entry, so screen readers tell the many buttons of a list apart.
 */
import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { createInstance } from 'i18next';
import { I18nextProvider } from 'react-i18next';
import enCommon from '../../locales/en/common.json';
import deCommon from '../../locales/de/common.json';
import { UserContext } from '@lib/context/UserContextProvider';
import type { CocktailSummaryDto } from '@lib/schemas/cocktails';

vi.mock('next/router', () => ({ useRouter: () => ({ query: { workspaceId: 'ws' }, push: vi.fn() }) }));

import { ManageColumn } from '@components/ManageColumn';
import { ItemActionMenu } from '@components/card-editor/ItemActionMenu';
import { CardGroupItem } from '@components/card-editor/CardGroupItem';

async function render(content: React.ReactNode, language: 'en' | 'de' = 'en') {
  const i18n = createInstance();
  await i18n.init({ lng: language, resources: { en: { common: enCommon }, de: { common: deCommon } }, defaultNS: 'common' });
  return renderToStaticMarkup(
    <I18nextProvider i18n={i18n}>
      {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
      <UserContext.Provider value={{ isUserPermitted: () => true } as any}>{content}</UserContext.Provider>
    </I18nextProvider>,
  );
}

/** The `aria-label` of the button that holds the "⋮" icon (react-icons renders it as an svg). */
function ellipsisButtonLabel(html: string): string | null {
  const button = [...html.matchAll(/<button[^>]*>.*?<\/button>/g)].map((match) => match[0]).find((candidate) => candidate.includes('<svg'));
  return button?.match(/aria-label="([^"]*)"/)?.[1] ?? null;
}

describe('"⋮" menu buttons', () => {
  it.each([
    ['en', 'More actions for Mojito'],
    ['de', 'Weitere Aktionen für Mojito'],
  ] as const)('ManageColumn names the row in %s', async (language, label) => {
    const html = await render(<ManageColumn id="c1" name="Mojito" entity="cocktails" onRefresh={vi.fn()} />, language);
    expect(ellipsisButtonLabel(html)).toBe(label);
    expect(html).toContain('aria-expanded="false"');
  });

  it('ItemActionMenu falls back to "More actions"', async () => {
    const html = await render(<ItemActionMenu actions={[{ label: 'Delete', onClick: vi.fn() }]} />);
    expect(ellipsisButtonLabel(html)).toBe(enCommon.moreActions);
  });

  it('a card item names its cocktail', async () => {
    const html = await render(
      <CardGroupItem
        groupIndex={0}
        itemIndex={0}
        cocktail={{ id: 'c1', name: 'Mojito' } as CocktailSummaryDto}
        loadingCocktails={false}
        viewMode="names"
        canMoveLeft={false}
        canMoveRight={false}
        onMoveLeft={vi.fn()}
        onMoveRight={vi.fn()}
        onRemove={vi.fn()}
        onSpecialPriceChange={vi.fn()}
      />,
    );
    expect(html).toContain('aria-label="More actions for Mojito"');
  });
});
