/**
 * Slide images on the monitor page come from the signage slide route, which needs the sign-in (a session or a bar device
 * with a MANAGER operator). Next's image optimizer does not forward cookies, so the images must load directly.
 */
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { createInstance } from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { SignageSlideList } from '@components/signage/SignageSlideList';
import { SignageSlideDisplay } from '@components/signage/SignageSlideDisplay';
import type { SignageSlideView } from '@lib/signage/types';

const URL = '/api/v1/workspaces/ws/admin/signage/slides/slide-1/image';
const SLIDE: SignageSlideView = {
  id: 'slide-1',
  content: URL,
  type: 'IMAGE',
  order: 0,
  enabled: true,
  weekdays: [],
  validFrom: null,
  validTo: null,
  dateExclusive: false,
};

async function render(element: React.ReactElement) {
  const i18n = createInstance();
  await i18n.init({ lng: 'en', resources: { en: {} } });
  return renderToStaticMarkup(<I18nextProvider i18n={i18n}>{element}</I18nextProvider>);
}

const imageSources = (html: string) => [...html.matchAll(/<img[^>]* src="([^"]*)"/g)].map((match) => match[1]);

describe('signage slide images', () => {
  it('load the slide route directly in the slide list and the live preview (not through /_next/image)', async () => {
    const noop = async () => undefined;
    const list = await render(
      <SignageSlideList
        slides={[SLIDE]}
        selectedIds={new Set()}
        onChange={() => undefined}
        onToggleSelect={() => undefined}
        onToggleSelectAll={() => undefined}
        onToggleEnabled={noop}
        onDelete={noop}
        onScheduleApply={noop}
      />,
    );
    const preview = await render(<SignageSlideDisplay slides={[SLIDE]} slideDurationSeconds={10} backgroundMode="BLURRED" />);
    for (const html of [list, preview]) {
      expect(imageSources(html).length).toBeGreaterThan(0);
      for (const src of imageSources(html)) expect(src).toBe(URL);
    }
  });
});
