import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { createInstance } from 'i18next';
import { I18nextProvider } from 'react-i18next';
import enManage from '../../../locales/en/manage.json';
import enCommon from '../../../locales/en/common.json';
import { UserContext } from '@lib/context/UserContextProvider';
import type { Role } from '@generated/prisma/client';
import type { CardDto } from '@lib/schemas/cards';

vi.mock('next/router', () => ({ useRouter: () => ({ query: { workspaceId: 'ws' }, replace: vi.fn() }) }));

import { CardEditorArchiveActions } from '@components/card-editor/CardEditorForm';

const roleRank: Record<string, number> = { USER: 0, MANAGER: 1, ADMIN: 2, OWNER: 3 };
const CARD: CardDto = { id: 'card', name: 'Card', date: null, archived: false, groupCount: 0, itemCount: 0, groups: [] };

async function render(role: Role) {
  const i18n = createInstance();
  await i18n.init({ lng: 'en', resources: { en: { manage: enManage, common: enCommon } }, defaultNS: 'manage' });
  // A bar device with a MANAGER operator reports the operator's role here, like a person with the role MANAGER.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const context = { isUserPermitted: (required: Role) => roleRank[role] >= roleRank[required] } as any;
  return renderToStaticMarkup(
    <I18nextProvider i18n={i18n}>
      <UserContext.Provider value={context}>
        <CardEditorArchiveActions card={CARD} workspaceId="ws" />
      </UserContext.Provider>
    </I18nextProvider>,
  );
}

describe('CardEditorArchiveActions', () => {
  it('offers deleting the card only to admins (the API needs ADMIN); managers may archive it', async () => {
    const manager = await render('MANAGER' as Role);
    expect(manager).toContain(enManage.archiveCard);
    expect(manager).not.toContain(enManage.deleteCard);

    const admin = await render('ADMIN' as Role);
    expect(admin).toContain(enManage.archiveCard);
    expect(admin).toContain(enManage.deleteCard);
  });
});
